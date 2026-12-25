import type { FastifyInstance } from "fastify";

import { problem } from "./responses.js";

/** True when any string or key inside the value holds a NUL character. */
function holdsNul(value: unknown): boolean {
  // A list instead of recursion: a deeply nested body must not exhaust the call stack.
  const pending = [value];
  while (pending.length > 0) {
    const next = pending.pop();
    if (typeof next === "string") {
      if (next.includes("\u0000")) return true;
    } else if (typeof next === "object" && next !== null) {
      for (const [key, inner] of Object.entries(next)) pending.push(key, inner);
    }
  }
  return false;
}

/**
 * PostgreSQL text cannot hold a NUL character: one that reaches a query fails there and becomes a 500.
 * This answers 400 for every route, so no schema has to remember it.
 */
export function registerTextGuard(app: FastifyInstance): void {
  app.addHook("preValidation", async (request, reply) => {
    if (!holdsNul(request.params) && !holdsNul(request.query) && !holdsNul(request.body)) return;
    reply.header("Cache-Control", "private, no-store");
    return problem(request, reply, 400, "Bad Request", "bad_request", "Text must not contain a NUL character.");
  });
}
