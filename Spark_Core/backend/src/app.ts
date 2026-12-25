import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import type { Pool } from "pg";
import { randomUUID } from "node:crypto";
import type { Writable } from "node:stream";

import type { AppConfig, AuthConfig } from "./config.js";
import { registerCommunityRoutes } from "./routes/communities/index.js";
import { registerAdminRoutes } from "./routes/admin/index.js";
import { registerWorkspaceRoutes } from "./routes/workspace/index.js";
import { registerOriginGuard } from "./routes/origin-guard.js";
import { registerTextGuard } from "./routes/text-guard.js";
import { registerAccountRoutes } from "./routes/account-credentials.js";
import { registerCredentialRoutes } from "./routes/auth-credentials.js";
import { registerAuthProxyRoutes } from "./routes/auth-proxy.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { buildOAuthProviders, type OAuthProvider, type OAuthProviderId } from "./modules/oauth/providers.js";
import { MockOAuthProvider } from "./modules/oauth/mock.js";
import { registerIdentityRoutes } from "./routes/oauth-identities.js";
import { registerMockOAuthRoutes } from "./routes/oauth-mock.js";
import { OAUTH_SIGNUP_COOKIE, OAUTH_STATE_COOKIE, isOAuthRedirectRoute, redactOAuthUrl } from "./routes/oauth-routes-table.js";
import { clearOAuthCookie } from "./routes/responses.js";
import { registerOAuthRoutes } from "./routes/oauth.js";
import { registerHealthRoute } from "./routes/health.js";
import { problem } from "./routes/responses.js";
import { RequestMetrics } from "./infrastructure/metrics.js";

export interface BuildAppOptions {
  readonly config: AppConfig;
  /** Runtime pool (spark_app). */
  readonly pool?: Pool;
  readonly redis?: Redis;
  readonly rateLimit?: boolean;
  readonly logger?: boolean;
  /** Overrides fetch for the auth-service forwarding routes (tests). */
  readonly fetchImpl?: typeof fetch;
  /** Request metrics shown on the admin system health page; one is created when omitted. */
  readonly metrics?: RequestMetrics;
}

export interface BuildAuthAppOptions {
  readonly config: AuthConfig;
  /** Login-only pool (spark_auth). */
  readonly pool?: Pool;
  readonly redis?: Redis;
  readonly rateLimit?: boolean;
  readonly logger?: boolean;
  /** Destination of the request log (tests); defaults to stdout. */
  readonly logStream?: Writable;
  /** Replaces the providers built from configuration (tests). */
  readonly oauthProviders?: ReadonlyMap<OAuthProviderId, OAuthProvider>;
}

interface BaseAppOptions {
  readonly title: string;
  readonly logLevel: string;
  readonly trustedProxies: readonly string[];
  readonly corsOrigins?: readonly string[];
  /** Accept a UUID X-Request-Id from the caller (only the trusted API reaches the auth process). */
  readonly acceptRequestId?: boolean;
  readonly rateLimitMax: number;
  readonly rateLimitWindowMs: number;
  /** Web app origin: a rate-limited OAuth start or callback redirects to its login page. */
  readonly appBaseUrl: string;
  /** Redis key prefix; each process needs its own so one request is not counted twice. */
  readonly rateLimitNamespace: string;
  readonly redis?: Redis | undefined;
  readonly rateLimit?: boolean | undefined;
  readonly logger?: boolean | undefined;
  readonly logStream?: Writable | undefined;
}

/** A serialization failure or deadlock: PostgreSQL undid the whole transaction, so the same request can be sent again. */
function isClash(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error.code === "40001" || error.code === "40P01");
}

function statusCode(error: unknown): number {
  if (
    typeof error === "object" &&
    error !== null &&
    "statusCode" in error &&
    typeof error.statusCode === "number"
  ) {
    return error.statusCode;
  }
  return 500;
}

function problemTitle(code: number): string {
  switch (code) {
    case 400: return "Bad Request";
    case 401: return "Unauthorized";
    case 403: return "Forbidden";
    case 404: return "Not Found";
    case 409: return "Conflict";
    case 429: return "Too Many Requests";
    case 500: return "Internal Server Error";
    default: return code >= 500 ? "Internal Server Error" : "Request Failed";
  }
}

function problemCode(code: number): string {
  switch (code) {
    case 400: return "bad_request";
    case 401: return "unauthenticated";
    case 403: return "forbidden";
    case 404: return "not_found";
    case 409: return "conflict";
    case 429: return "rate_limit_exceeded";
    case 500: return "internal_error";
    default: return code >= 500 ? "internal_error" : "request_failed";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

async function createBaseApp(options: BaseAppOptions): Promise<FastifyInstance> {
  const app: FastifyInstance = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: options.logLevel,
            ...(options.logStream ? { stream: options.logStream } : {}),
            serializers: {
              // The default serializer prints the full URL; OAuth callbacks carry the provider's code and the state.
              req: (request: FastifyRequest) => ({
                method: request.method,
                url: redactOAuthUrl(request.url),
                host: request.host,
                remoteAddress: request.ip,
                remotePort: request.socket?.remotePort ?? 0,
              }),
            },
            redact: [
              "req.headers.authorization",
              "req.headers.cookie",
              "res.headers.set-cookie",
            ],
          },
    trustProxy: options.trustedProxies.length > 0 ? [...options.trustedProxies] : false,
    bodyLimit: 1_048_576,
    requestIdHeader: false,
    genReqId: (request) => {
      const incoming = request.headers["x-request-id"];
      return options.acceptRequestId && typeof incoming === "string" && UUID.test(incoming) ? incoming : randomUUID();
    },
  });

  app.addHook("onSend", async (request, reply) => {
    reply.header("X-Request-Id", request.id);
  });

  app.setErrorHandler(async (error, request, reply) => {
    const code = statusCode(error);
    const clash = isClash(error);
    if (clash) request.log.warn({ err: error }, "Two changes collided");
    if ((clash || code === 429) && isOAuthRedirectRoute(request.method, request.routeOptions.url)) {
      // Retry-After (set by the limiter) is kept; the flow cookies are cleared so the person can start over later.
      clearOAuthCookie(reply, OAUTH_STATE_COOKIE);
      clearOAuthCookie(reply, OAUTH_SIGNUP_COOKIE);
      return reply
        .code(302)
        .header("Cache-Control", "private, no-store")
        .header("Location", `${options.appBaseUrl}/login?oauth_error=${clash ? "provider_error" : "rate_limited"}`)
        .send();
    }
    if (clash) {
      reply.header("Cache-Control", "private, no-store").header("Retry-After", "1");
      return problem(request, reply, 503, "Service Unavailable", "retry_later", "The request collided with another change. Try again.");
    }
    if (code >= 500) {
      request.log.error({ err: error }, "Request failed");
    }
    const message =
      typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
        ? error.message
        : "The request could not be processed.";

    return reply
      .code(code)
      .header("Cache-Control", "private, no-store")
      .type("application/problem+json")
      .send({
        type: "about:blank",
        title: problemTitle(code),
        status: code,
        code: problemCode(code),
        detail: code === 500 ? "An unexpected error occurred." : message,
        instance: request.url,
        requestId: request.id,
      });
  });

  registerTextGuard(app);

  await app.register(swagger, {
    openapi: { info: { title: options.title, version: "0.1.0" } },
  });
  await app.register(helmet);
  if (options.corsOrigins) {
    await app.register(cors, {
      credentials: true,
      origin: [...options.corsOrigins],
    });
  }

  if (options.rateLimit !== false) {
    if (!options.redis) throw new Error("Redis is required for rate limiting");
    await app.register(rateLimit, {
      redis: options.redis,
      global: true,
      max: options.rateLimitMax,
      timeWindow: options.rateLimitWindowMs,
      nameSpace: options.rateLimitNamespace,
      skipOnError: false,
    });
  }

  registerHealthRoute(app);

  app.setNotFoundHandler(async (request, reply) =>
    reply
      .code(404)
      .header("Cache-Control", "private, no-store")
      .type("application/problem+json")
      .send({
        type: "about:blank",
        title: "Not Found",
        status: 404,
        code: "not_found",
        detail: "The requested resource was not found.",
        instance: request.url,
        requestId: request.id,
      }),
  );

  return app;
}

/** Public API process: runtime pool only; credential routes are forwarded to the auth process. */
export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { config } = options;
  const app = await createBaseApp({
    title: "Spark API",
    rateLimitNamespace: "spark-api-rate-limit-",
    logLevel: config.logLevel,
    trustedProxies: config.trustedProxies,
    corsOrigins: config.corsOrigins,
    rateLimitMax: config.rateLimitMax,
    rateLimitWindowMs: config.rateLimitWindowMs,
    appBaseUrl: config.appBaseUrl,
    redis: options.redis,
    rateLimit: options.rateLimit,
    logger: options.logger,
  });
  const metrics = options.metrics ?? new RequestMetrics();
  // Route patterns, not raw URLs, so ids in paths do not create one entry per item.
  app.addHook("onResponse", async (request, reply) => {
    metrics.record(request.method, request.routeOptions.url ?? "unmatched", reply.statusCode, reply.elapsedTime);
  });
  app.addHook("onClose", async () => metrics.close());
  // The mock provider's form exists (and is exempt from the origin guard) only outside production.
  const mockRoutes = process.env.NODE_ENV !== "production";
  registerOriginGuard(app, config.corsOrigins, { mockRoutes });
  registerAuthProxyRoutes(app, { authServiceUrl: config.authServiceUrl, appBaseUrl: config.appBaseUrl, fetchImpl: options.fetchImpl, mockRoutes });
  if (options.pool) {
    registerAuthRoutes(app, { pool: options.pool });
    registerAdminRoutes(app, { pool: options.pool, redis: options.redis, metrics });
    registerWorkspaceRoutes(app, { pool: options.pool });
    registerCommunityRoutes(app, { pool: options.pool });
  }
  return app;
}

/** Private auth process: the only holder of the login-only database role. No CORS: it is not browser-facing. */
export async function buildAuthApp(options: BuildAuthAppOptions): Promise<FastifyInstance> {
  const { config } = options;
  const app = await createBaseApp({
    title: "Spark Auth",
    acceptRequestId: true,
    rateLimitNamespace: "spark-auth-rate-limit-",
    logLevel: config.logLevel,
    trustedProxies: config.trustedProxies,
    rateLimitMax: config.rateLimitMax,
    rateLimitWindowMs: config.rateLimitWindowMs,
    appBaseUrl: config.appBaseUrl,
    redis: options.redis,
    rateLimit: options.rateLimit,
    logger: options.logger,
    logStream: options.logStream,
  });
  if (options.pool) {
    registerCredentialRoutes(app, { pool: options.pool });
    registerAccountRoutes(app, { pool: options.pool, redis: options.redis });
    registerIdentityRoutes(app, { pool: options.pool });
    // The OAuth flow keeps its state in Redis; without it (tests that skip Redis) the routes are not registered.
    if (options.redis) {
      const providers = options.oauthProviders ?? buildOAuthProviders(config);
      registerOAuthRoutes(app, { pool: options.pool, redis: options.redis, config, providers });
      const mock = providers.get("mock");
      if (config.oauthMock && mock instanceof MockOAuthProvider) registerMockOAuthRoutes(app, { config, provider: mock });
    }
  }
  return app;
}
