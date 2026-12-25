import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { SESSION_COOKIE, parseCookies } from "../infrastructure/database/session.js";
import { ACCOUNT_ROUTES } from "./account-routes.js";
import { CREDENTIAL_RATE_LIMITS, SIGN_IN_PATH, SIGN_UP_PATH } from "./auth-credentials.js";
import { OAUTH_ROUTES, OAUTH_SIGNUP_COOKIE, OAUTH_STATE_COOKIE, isOAuthRedirectRoute } from "./oauth-routes-table.js";
import { problem } from "./responses.js";

export interface AuthProxyOptions {
  /** Base URL of the auth process, e.g. http://127.0.0.1:4100. */
  readonly authServiceUrl: string;
  /** Public web app origin: where an unreachable auth process sends a browser that was mid-way through an OAuth redirect. */
  readonly appBaseUrl: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch | undefined;
  /** Registers the mock provider's form routes; defaults to everywhere except production. */
  readonly mockRoutes?: boolean | undefined;
}

/**
 * Where a request goes: the route it matched, with its parameters encoded, on the auth process. Never built from the
 * request line, which may name another host ("GET http://host/...") or climb out of the route with ".." or "\\".
 * Null when a parameter is itself a dot segment.
 */
function authServiceTarget(authServiceUrl: string, routeUrl: string, request: FastifyRequest): URL | null {
  const params = request.params as Record<string, string>;
  const path = routeUrl.replace(/:(\w+)/gu, (_match, name: string) => encodeURIComponent(params[name] ?? ""));
  const queryAt = request.url.indexOf("?");
  const target = new URL(path + (queryAt === -1 ? "" : request.url.slice(queryAt)), authServiceUrl);
  return target.pathname === path ? target : null;
}

/**
 * Forwards the public credential and account-security routes (sign-up, sign-in, email verification,
 * password reset and change, session management, OAuth sign-in and linked identities) to the auth process. The API never holds the
 * login database credentials; it relays the request and the auth process's response verbatim.
 */
export function registerAuthProxyRoutes(app: FastifyInstance, options: AuthProxyOptions): void {
  const fetchImpl = options.fetchImpl ?? fetch;
  const mockRoutes = options.mockRoutes ?? process.env.NODE_ENV !== "production";
  // Above worst-case Argon2id hashing plus the database call, so a slow sign-up that commits is not
  // reported to the client as unavailable.
  const timeoutMs = options.timeoutMs ?? 15_000;

  interface ProxyRoute { method: "GET" | "POST" | "DELETE"; url: string; config: object; oauthCookies?: boolean | undefined; form?: boolean | undefined; mock?: boolean | undefined }
  const routes: ProxyRoute[] = [
    ...([SIGN_UP_PATH, SIGN_IN_PATH] as const).map((url) => ({ method: "POST" as const, url, config: { rateLimit: { max: CREDENTIAL_RATE_LIMITS[url], timeWindow: 60 * 1000 } } })),
    ...ACCOUNT_ROUTES.map((route) => ({ method: route.method, url: route.url, config: route.rateLimit ? { rateLimit: route.rateLimit } : {} })),
    // The mock provider's form exists only outside production.
    ...OAUTH_ROUTES.filter((route) => !route.mockOnly || mockRoutes).map((route) => ({
      method: route.method,
      url: route.url,
      config: route.rateLimit ? { rateLimit: route.rateLimit } : {},
      oauthCookies: route.oauthCookies,
      form: route.form,
      mock: route.mockOnly,
    })),
  ];

  const addRoute = (instance: FastifyInstance, route: ProxyRoute) => {
    instance.route({
      method: route.method,
      url: route.url,
      config: route.config,
      handler: async (request: FastifyRequest, reply: FastifyReply) => {
        reply.header("Cache-Control", "private, no-store");
        const target = authServiceTarget(options.authServiceUrl, route.url, request);
        if (!target) return problem(request, reply, 404, "Not Found", "not_found", "The requested resource was not found.");

        // Only the client address, request id, user agent (shown in the session list) and session cookie cross the boundary.
        const headers: Record<string, string> = { "x-forwarded-for": request.ip, "x-request-id": request.id };
        const userAgent = request.headers["user-agent"];
        if (typeof userAgent === "string") headers["user-agent"] = userAgent;
        const sessionToken = parseCookies(request.headers.cookie)[SESSION_COOKIE];
        const cookies = sessionToken ? [`${SESSION_COOKIE}=${encodeURIComponent(sessionToken)}`] : [];
        if (route.oauthCookies) {
          // Only the two OAuth flow cookies; they are opaque hex tokens, so no re-encoding is needed.
          const all = parseCookies(request.headers.cookie);
          for (const name of [OAUTH_STATE_COOKIE, OAUTH_SIGNUP_COOKIE]) {
            if (all[name]) cookies.push(`${name}=${encodeURIComponent(all[name])}`);
          }
        }
        if (cookies.length > 0) headers.cookie = cookies.join("; ");
        // Forward the parsed body as-is (including null) so validation errors match the old single process.
        // The mock form is the one urlencoded body; it is passed through unparsed.
        const body = request.body === undefined ? undefined : route.form ? String(request.body) : JSON.stringify(request.body);
        if (body !== undefined) headers["content-type"] = route.form ? "application/x-www-form-urlencoded" : "application/json";

        let upstream: Response;
        let payload: string;
        try {
          upstream = await fetchImpl(target, {
            method: route.method,
            headers,
            ...(body === undefined ? {} : { body }),
            redirect: "manual",
            signal: AbortSignal.timeout(timeoutMs),
          });
          // The timeout also covers reading the body, so read it inside the same guard.
          payload = await upstream.text();
        } catch (error) {
          request.log.error({ err: error }, "Auth service unreachable");
          // Start and callback are top-level navigations: end on the login page, not on raw JSON.
          if (isOAuthRedirectRoute(route.method, route.url)) {
            return reply.code(302).header("Location", `${options.appBaseUrl}/login?oauth_error=provider_error`).send();
          }
          return problem(request, reply, 503, "Service Unavailable", "auth_unavailable", "Sign-in is temporarily unavailable. Try again shortly.");
        }

        const setCookie = upstream.headers.getSetCookie();
        if (setCookie.length > 0) reply.header("Set-Cookie", setCookie);
        const retryAfter = upstream.headers.get("retry-after");
        if (retryAfter) reply.header("Retry-After", retryAfter);
        // OAuth start and callback answer with redirects the browser must follow; the target was built by the auth process.
        const location = upstream.headers.get("location");
        if (location && upstream.status >= 300 && upstream.status < 400) reply.header("Location", location);
        // Only the mock form relays its CSP (its redirect chain ends on the web app); elsewhere the API's own applies.
        const csp = upstream.headers.get("content-security-policy");
        if (route.mock && csp) reply.header("Content-Security-Policy", csp);
        reply.type(upstream.headers.get("content-type") ?? "application/json");
        return reply.code(upstream.status).send(payload);
      },
    });
  };

  for (const route of routes) {
    if (!route.form) {
      addRoute(app, route);
      continue;
    }
    // A scope of its own, so the urlencoded parser exists only for the mock form.
    void app.register(async (scope) => {
      scope.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_request, body, done) => done(null, body));
      addRoute(scope, route);
    });
  }
}
