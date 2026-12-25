import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";

import { loadSessionPrincipal, readSessionTokenHash } from "../infrastructure/database/session.js";
import { IDENTITIES_PATH, IDENTITY_BY_PROVIDER_PATH, oauthRouteConfig } from "./oauth-routes-table.js";
import { isProviderId } from "./oauth.js";
import { clearSessionCookie, problem } from "./responses.js";

export interface IdentityRoutesOptions {
  /** Pool connected as the login-only role (spark_auth). */
  readonly pool: Pool;
}

interface IdentityRow {
  provider: string;
  provider_email: string | null;
  linked_at: Date;
  last_login_at: Date | null;
}

export function registerIdentityRoutes(app: FastifyInstance, options: IdentityRoutesOptions): void {
  const { pool } = options;

  /** The session cookie's hash, or a 401 already sent (null). */
  function requireCookie(request: FastifyRequest, reply: FastifyReply): Buffer | null {
    const hash = readSessionTokenHash(request.headers.cookie);
    if (!hash) {
      void problem(request, reply, 401, "Unauthorized", "unauthenticated", "No active session.");
      return null;
    }
    return hash;
  }

  const sessionExpired = (request: FastifyRequest, reply: FastifyReply) => {
    clearSessionCookie(reply);
    return problem(request, reply, 401, "Unauthorized", "session_expired", "Session has expired or was revoked.");
  };

  // GET /api/v1/auth/identities
  app.get(IDENTITIES_PATH, { config: oauthRouteConfig("GET", IDENTITIES_PATH) }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const hash = requireCookie(request, reply);
    if (!hash) return reply;
    // The list functions answer empty for a dead session; authenticate first so that is a 401.
    if (!(await loadSessionPrincipal(pool, hash))) return sessionExpired(request, reply);
    const [identities, password] = await Promise.all([
      pool.query<IdentityRow>("SELECT provider, provider_email, linked_at, last_login_at FROM spark.auth_list_identities($1)", [hash]),
      pool.query<{ result: boolean }>("SELECT spark.auth_has_password($1) AS result", [hash]),
    ]);
    return {
      hasPassword: password.rows[0]?.result === true,
      items: identities.rows.map((row) => ({ provider: row.provider, email: row.provider_email, linkedAt: row.linked_at, lastLoginAt: row.last_login_at })),
    };
  });

  // DELETE /api/v1/auth/identities/:provider
  app.delete(
    IDENTITY_BY_PROVIDER_PATH,
    { config: oauthRouteConfig("DELETE", IDENTITY_BY_PROVIDER_PATH) },
    async (request: FastifyRequest<{ Params: { provider: string } }>, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const hash = requireCookie(request, reply);
      if (!hash) return reply;
      const provider = request.params.provider;
      if (!isProviderId(provider)) return problem(request, reply, 404, "Not Found", "not_linked", "This provider is not connected to your account.");
      const result = (await pool.query<{ result: string }>("SELECT spark.auth_oauth_unlink($1,$2) AS result", [hash, provider])).rows[0]?.result;
      switch (result) {
        case "unlinked":
          return reply.code(204).send();
        case "not_linked":
          return problem(request, reply, 404, "Not Found", "not_linked", "This provider is not connected to your account.");
        case "last_sign_in_method":
          return problem(request, reply, 409, "Conflict", "last_sign_in_method", "This is your only way to sign in. Set a password or connect another provider first.");
        case "no_session":
          return sessionExpired(request, reply);
        default:
          throw new Error(`Unexpected OAuth unlink outcome: ${result ?? "none"}`);
      }
    },
  );
}
