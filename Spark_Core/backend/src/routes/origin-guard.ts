import type { FastifyInstance } from "fastify";

import { OAUTH_MOCK_AUTHORIZE_PATH } from "./oauth-routes-table.js";
import { problem } from "./responses.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Defence in depth against cross-site request forgery on cookie-authenticated mutations.
 * SameSite=Lax already keeps the session cookie off cross-site requests; this also stops requests
 * from same-site hosts that are not an allowed frontend origin (a sibling subdomain or preview host).
 * Requests without browser metadata (server-to-server calls, tests) carry no Origin and pass through.
 */
export function registerOriginGuard(app: FastifyInstance, allowedOrigins: readonly string[], options: { readonly mockRoutes: boolean }): void {
  app.addHook("onRequest", async (request, reply) => {
    // Every path counts: the router also accepts spellings such as /%61pi/v1, so comparing the raw URL would miss some.
    if (SAFE_METHODS.has(request.method)) return;
    // The mock provider's form posts from the API's own origin; exempt only while the mock routes exist (never in production).
    if (options.mockRoutes && request.routeOptions.url === OAUTH_MOCK_AUTHORIZE_PATH) return;
    const site = request.headers["sec-fetch-site"];
    const origin = request.headers.origin;
    if (site === "cross-site" || (typeof origin === "string" && !allowedOrigins.includes(origin))) {
      reply.header("Cache-Control", "private, no-store");
      return problem(request, reply, 403, "Forbidden", "origin_not_allowed", "This request did not come from an allowed Spark origin.");
    }
  });
}
