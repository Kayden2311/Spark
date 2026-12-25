import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import type { Pool } from "pg";

import { hashPassword, verifyPassword } from "../infrastructure/database/password.js";
import { hashSessionToken, loadSessionPrincipal, readSessionTokenHash } from "../infrastructure/database/session.js";
import {
  ACCOUNT_ROUTES,
  EMAIL_VERIFICATION_CONFIRM_PATH,
  EMAIL_VERIFICATION_INVITATION_PATH,
  EMAIL_VERIFICATION_PATH,
  CHANGE_PASSWORD_USER_LIMIT,
  FORGOT_EMAIL_LIMIT,
  PASSWORD_CHANGE_PATH,
  PASSWORD_FORGOT_PATH,
  PASSWORD_RESET_PATH,
  RESEND_USER_LIMIT,
  SESSIONS_PATH,
  SESSIONS_REVOKE_OTHERS_PATH,
  SESSION_BY_ID_PATH,
} from "./account-routes.js";
import { deviceLabel } from "./device-label.js";
import { clearSessionCookie, problem } from "./responses.js";
import { idParams, invalidInputDetail, isInvalidParameter } from "./session-guard.js";

// Account-security routes run only in the auth process (spark_auth). Raw tokens and passwords exist only
// in the request body of these routes: they are hashed here, never logged, echoed or placed in a URL.

const TOKEN_PATTERN = "^[0-9a-f]{64}$";
const tokenProperty = { type: "string", pattern: TOKEN_PATTERN } as const;
// Length is checked in the handler (weak_password) so the client gets one stable code; the schema only bounds the body.
const passwordProperty = { type: "string", maxLength: 4096 } as const;

// Messages the account functions raise with 22023 for malformed hashes (the schema normally stops these first).
const KNOWN_INPUT_ERRORS: ReadonlySet<string> = new Set(["Invalid token", "Invalid password"]);

function body(required: readonly string[], properties: Record<string, unknown>) {
  // Fastify strips unknown keys instead of failing; propertyNames makes them a 400.
  return { type: "object", required, propertyNames: { enum: Object.keys(properties) }, properties, additionalProperties: false } as const;
}

function isWeakPassword(password: string): boolean {
  return password.length < 12 || Buffer.byteLength(password, "utf8") > 1024;
}

interface RouteConfig { readonly rateLimit?: { max: number; timeWindow: number; keyGenerator?: (request: FastifyRequest) => string } }
const configFor = (path: string, method: string): RouteConfig => {
  const route = ACCOUNT_ROUTES.find((candidate) => candidate.url === path && candidate.method === method);
  if (!route) throw new Error(`Unknown account route ${method} ${path}`);
  return route.rateLimit ? { rateLimit: route.rateLimit } : {};
};

export interface AccountRoutesOptions {
  /** Pool connected as the login-only role (spark_auth). */
  readonly pool: Pool;
  /** Redis for the per-email forgot-password bucket; absent in tests that disable rate limiting. */
  readonly redis?: Redis | undefined;
}

interface SessionRow {
  id: string;
  created_at: Date;
  last_seen_at: Date;
  expires_at: Date;
  auth_method: string;
  user_agent: string | null;
  current: boolean;
}

export function registerAccountRoutes(app: FastifyInstance, options: AccountRoutesOptions): void {
  const { pool, redis } = options;

  const noStore = (reply: FastifyReply) => reply.header("Cache-Control", "private, no-store");

  /** The session cookie's hash, or a 401 already sent (null). */
  function requireCookie(request: FastifyRequest, reply: FastifyReply): Buffer | null {
    const hash = readSessionTokenHash(request.headers.cookie);
    if (!hash) {
      void problem(request, reply, 401, "Unauthorized", "unauthenticated", "No active session.");
      return null;
    }
    return hash;
  }

  function sessionExpired(request: FastifyRequest, reply: FastifyReply) {
    clearSessionCookie(reply);
    return problem(request, reply, 401, "Unauthorized", "session_expired", "Session has expired or was revoked.");
  }

  async function listSessions(hash: Buffer): Promise<SessionRow[]> {
    return (await pool.query<SessionRow>(
      "SELECT id, created_at, last_seen_at, expires_at, auth_method, user_agent, current FROM spark.auth_list_sessions($1)",
      [hash],
    )).rows;
  }

  /**
   * Fixed-window bucket in Redis; answers 429 with Retry-After and returns false when full. Fails closed:
   * a Redis error propagates as a 500, like the plugin limiter (skipOnError false). No-op without Redis (tests).
   */
  async function takeToken(request: FastifyRequest, reply: FastifyReply, key: string, limit: { max: number; windowSeconds: number }): Promise<boolean> {
    if (!redis) return true;
    // One MULTI: INCR creates the key on the first hit and EXPIRE ... NX sets the window only while the key has
    // no TTL, so the bucket cannot outlive its window (a separate SET then INCR could leave an immortal key).
    const replies = await redis.multi().incr(key).expire(key, limit.windowSeconds, "NX").ttl(key).exec();
    const failed = replies?.find(([error]) => error)?.[0];
    if (!replies || failed) throw failed ?? new Error("Redis transaction aborted");
    if (Number(replies[0]?.[1]) <= limit.max) return true;
    reply.header("Retry-After", String(Math.max(1, Number(replies[2]?.[1]) || 1)));
    void problem(request, reply, 429, "Too Many Requests", "rate_limit_exceeded", "Too many attempts. Try again later.");
    return false;
  }

  /** Per-user bucket: resolves the session's user (401 when dead) so every session of one user shares the count. */
  async function takeUserToken(request: FastifyRequest, reply: FastifyReply, hash: Buffer, name: string, limit: { max: number; windowSeconds: number }): Promise<boolean> {
    if (!redis) return true;
    const principal = await loadSessionPrincipal(pool, hash);
    if (!principal) {
      void sessionExpired(request, reply);
      return false;
    }
    return takeToken(request, reply, `spark-auth-${name}:${principal.userId}`, limit);
  }

  /** Runs a database call, answering 400 for the 22023 errors our own functions raise. Undefined after answering. */
  async function guarded<T>(request: FastifyRequest, reply: FastifyReply, work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (error) {
      if (isInvalidParameter(error)) {
        void problem(request, reply, 400, "Bad Request", "invalid_input", invalidInputDetail(error, KNOWN_INPUT_ERRORS));
        return undefined;
      }
      throw error;
    }
  }

  const invalidToken = (request: FastifyRequest, reply: FastifyReply) =>
    problem(request, reply, 400, "Bad Request", "invalid_token", "This link is invalid or was already used.");
  const expiredToken = (request: FastifyRequest, reply: FastifyReply) =>
    problem(request, reply, 410, "Gone", "token_expired", "This link has expired. Request a new one.");
  const weakPassword = (request: FastifyRequest, reply: FastifyReply) =>
    problem(request, reply, 400, "Bad Request", "weak_password", "Use a password of at least 12 characters (at most 1024 bytes).");

  // POST /api/v1/auth/email-verification
  app.post(EMAIL_VERIFICATION_PATH, { config: configFor(EMAIL_VERIFICATION_PATH, "POST") }, async (request, reply) => {
    noStore(reply);
    const hash = requireCookie(request, reply);
    if (!hash) return reply;
    if (!(await takeUserToken(request, reply, hash, "resend-verification", RESEND_USER_LIMIT))) return reply;
    const result = (await pool.query<{ result: string }>("SELECT spark.auth_request_email_verification($1) AS result", [hash])).rows[0]?.result;
    if (result === "queued") return reply.code(202).send({ status: "queued" });
    if (result === "already_verified") return reply.code(200).send({ status: "verified" });
    if (result === "no_session") return sessionExpired(request, reply);
    throw new Error(`Unexpected verification request outcome: ${result ?? "none"}`);
  });

  // POST /api/v1/auth/email-verification/confirm
  app.post(
    EMAIL_VERIFICATION_CONFIRM_PATH,
    { config: configFor(EMAIL_VERIFICATION_CONFIRM_PATH, "POST"), schema: { body: body(["token"], { token: tokenProperty }) } },
    async (request: FastifyRequest<{ Body: { token: string } }>, reply) => {
      noStore(reply);
      const rows = await guarded(request, reply, async () =>
        (await pool.query<{ outcome: string }>("SELECT outcome FROM spark.auth_verify_email($1)", [hashSessionToken(request.body.token)])).rows);
      if (!rows) return reply;
      const outcome = rows[0]?.outcome;
      if (outcome === "verified" || outcome === "already_verified") return reply.code(200).send({ status: "verified" });
      if (outcome === "expired_token") return expiredToken(request, reply);
      if (outcome === "invalid_token") return invalidToken(request, reply);
      throw new Error(`Unexpected email verification outcome: ${outcome ?? "none"}`);
    },
  );

  // POST /api/v1/auth/email-verification/invitation
  app.post(
    EMAIL_VERIFICATION_INVITATION_PATH,
    { config: configFor(EMAIL_VERIFICATION_INVITATION_PATH, "POST"), schema: { body: body(["token"], { token: tokenProperty }) } },
    async (request: FastifyRequest<{ Body: { token: string } }>, reply) => {
      noStore(reply);
      const hash = requireCookie(request, reply);
      if (!hash) return reply;
      // The database also answers invalid_invitation for a dead session; authenticate first so that is a 401.
      if (!(await loadSessionPrincipal(pool, hash))) return sessionExpired(request, reply);
      const result = await guarded(request, reply, async () =>
        (await pool.query<{ result: string }>("SELECT spark.auth_verify_email_by_invitation($1,$2) AS result", [hash, hashSessionToken(request.body.token)])).rows[0]?.result);
      if (result === undefined) return reply;
      if (result === "verified" || result === "already_verified") return reply.code(200).send({ status: "verified" });
      if (result === "mismatch") return problem(request, reply, 409, "Conflict", "email_mismatch", "This invitation was sent to a different email address than your account's.");
      if (result === "invalid_invitation") return problem(request, reply, 404, "Not Found", "invalid_invitation", "This invitation is invalid or has expired.");
      throw new Error(`Unexpected invitation verification outcome: ${result}`);
    },
  );

  // POST /api/v1/auth/password/forgot
  app.post(
    PASSWORD_FORGOT_PATH,
    { config: configFor(PASSWORD_FORGOT_PATH, "POST"), schema: { body: body(["email"], { email: { type: "string", format: "email", maxLength: 320 } }) } },
    async (request: FastifyRequest<{ Body: { email: string } }>, reply) => {
      noStore(reply);
      const email = request.body.email.trim().toLowerCase();
      if (redis) {
        // Per-email bucket over the submitted address (known or not), so the answer reveals nothing; the key is a hash.
        const key = `spark-auth-forgot-email:${createHash("sha256").update(email).digest("hex")}`;
        if (!(await takeToken(request, reply, key, FORGOT_EMAIL_LIMIT))) return reply;
      }
      // Same call, same answer whether or not the account exists; the worker sends the email.
      await pool.query("SELECT spark.auth_request_password_reset($1)", [email]);
      return reply.code(202).send({ status: "sent_if_exists" });
    },
  );

  // POST /api/v1/auth/password/reset
  app.post(
    PASSWORD_RESET_PATH,
    { config: configFor(PASSWORD_RESET_PATH, "POST"), schema: { body: body(["token", "password"], { token: tokenProperty, password: passwordProperty }) } },
    async (request: FastifyRequest<{ Body: { token: string; password: string } }>, reply) => {
      noStore(reply);
      if (isWeakPassword(request.body.password)) return weakPassword(request, reply);
      const passwordHash = await hashPassword(request.body.password);
      const result = await guarded(request, reply, async () =>
        (await pool.query<{ result: string }>("SELECT spark.auth_reset_password($1,$2) AS result", [hashSessionToken(request.body.token), passwordHash])).rows[0]?.result);
      if (result === undefined) return reply;
      // Resetting signs nobody in; the database already revoked every session.
      if (result === "reset") return reply.code(200).send({ status: "reset" });
      if (result === "expired_token") return expiredToken(request, reply);
      if (result === "invalid_token") return invalidToken(request, reply);
      throw new Error(`Unexpected password reset outcome: ${result}`);
    },
  );

  // POST /api/v1/auth/password/change
  app.post(
    PASSWORD_CHANGE_PATH,
    {
      config: configFor(PASSWORD_CHANGE_PATH, "POST"),
      schema: { body: body(["newPassword"], { currentPassword: passwordProperty, newPassword: passwordProperty }) },
    },
    async (request: FastifyRequest<{ Body: { currentPassword?: string; newPassword: string } }>, reply) => {
      noStore(reply);
      const hash = requireCookie(request, reply);
      if (!hash) return reply;
      if (!(await takeUserToken(request, reply, hash, "change-password", CHANGE_PASSWORD_USER_LIMIT))) return reply;
      // Also the liveness check (no rows: no live session) and the source of otherSessionsRevoked.
      const sessions = await listSessions(hash);
      if (sessions.length === 0) return sessionExpired(request, reply);
      if (isWeakPassword(request.body.newPassword)) return weakPassword(request, reply);

      const existing = (await pool.query<{ password_hash: string | null }>("SELECT password_hash FROM spark.auth_password_for_change($1)", [hash])).rows[0];
      // No row for a live session means an account without a password yet: it may set its first one.
      if (existing?.password_hash) {
        const current = request.body.currentPassword;
        if (current === undefined || !(await verifyPassword(existing.password_hash, current))) {
          return problem(request, reply, 403, "Forbidden", "wrong_password", "The current password is incorrect.");
        }
      }

      const passwordHash = await hashPassword(request.body.newPassword);
      const result = await guarded(request, reply, async () =>
        (await pool.query<{ result: string }>("SELECT spark.auth_change_password($1,$2) AS result", [hash, passwordHash])).rows[0]?.result);
      if (result === undefined) return reply;
      if (result === "no_session") return sessionExpired(request, reply);
      if (result !== "changed") throw new Error(`Unexpected password change outcome: ${result}`);
      // Counted just before the change: sessions other than the caller's are the ones the database revokes.
      return reply.code(200).send({ status: "changed", otherSessionsRevoked: sessions.filter((row) => !row.current).length });
    },
  );

  // GET /api/v1/auth/sessions
  app.get(SESSIONS_PATH, { config: configFor(SESSIONS_PATH, "GET") }, async (request, reply) => {
    noStore(reply);
    const hash = requireCookie(request, reply);
    if (!hash) return reply;
    const rows = await listSessions(hash);
    if (rows.length === 0) return sessionExpired(request, reply);
    return reply.code(200).send({
      items: rows.map((row) => ({
        id: row.id,
        createdAt: row.created_at.toISOString(),
        lastSeenAt: row.last_seen_at.toISOString(),
        expiresAt: row.expires_at.toISOString(),
        method: row.auth_method === "oauth" ? "oauth" : "password",
        device: deviceLabel(row.user_agent),
        current: row.current,
      })),
    });
  });

  // DELETE /api/v1/auth/sessions/:id
  app.delete(
    SESSION_BY_ID_PATH,
    { config: configFor(SESSION_BY_ID_PATH, "DELETE"), schema: { params: idParams } },
    async (request: FastifyRequest<{ Params: { id: string } }>, reply) => {
      noStore(reply);
      const hash = requireCookie(request, reply);
      if (!hash) return reply;
      const rows = await listSessions(hash);
      if (rows.length === 0) return sessionExpired(request, reply);
      const target = rows.find((row) => row.id === request.params.id);
      const notFound = () => problem(request, reply, 404, "Not Found", "session_not_found", "Session not found.");
      if (!target) return notFound();
      const result = (await pool.query<{ result: string }>("SELECT spark.auth_revoke_session_by_id($1,$2) AS result", [hash, target.id])).rows[0]?.result;
      if (result === "not_found") return notFound();
      if (result !== "revoked") throw new Error(`Unexpected session revoke outcome: ${result ?? "none"}`);
      if (target.current) clearSessionCookie(reply);
      return reply.code(204).send();
    },
  );

  // POST /api/v1/auth/sessions/revoke-others
  app.post(SESSIONS_REVOKE_OTHERS_PATH, { config: configFor(SESSIONS_REVOKE_OTHERS_PATH, "POST") }, async (request, reply) => {
    noStore(reply);
    const hash = requireCookie(request, reply);
    if (!hash) return reply;
    if ((await listSessions(hash)).length === 0) return sessionExpired(request, reply);
    const revoked = (await pool.query<{ result: number }>("SELECT spark.auth_revoke_other_sessions($1) AS result", [hash])).rows[0]?.result ?? 0;
    return reply.code(200).send({ revoked: Number(revoked) });
  });
}
