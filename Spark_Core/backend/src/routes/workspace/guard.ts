import type { FastifyReply, FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";

import { loadSessionPrincipal, readSessionTokenHash, withSessionContext } from "../../infrastructure/database/session.js";
import { parseIfMatch } from "../../modules/work/domain/etag.js";
import { emailUnverified, problem } from "../responses.js";
import { databaseDenial, invalidInputDetail, isInvalidParameter } from "../session-guard.js";

export interface Member {
  userId: string;
  tokenHash: Buffer;
}

// Messages the database functions behind the member routes raise with 22023; anything else gets a generic message.
// tests/database-contract.test.ts compares the list with the migrations.
export const MEMBER_INPUT_ERRORS: ReadonlySet<string> = new Set([
  "Invalid workspace name",
  "Invalid workspace slug",
  "Invalid invitation email",
  "Invalid invitation role",
  "Invalid invitation expiry",
  "Invalid member role",
  "Invalid project key",
  "Invalid project name",
  "Invalid project description",
  "Invalid methodology",
  "Invalid project dates",
  "Invalid sprint length",
  "Invalid project statuses",
  "Invalid project phases",
  "Invalid issue title",
  "Invalid issue description",
  "Invalid issue type",
  "Invalid issue priority",
  "Invalid story points",
  "Invalid due date",
  "Invalid issue status",
  "Invalid issue phase",
  "Invalid issue position",
  "Invalid issue patch",
  "Invalid idempotency key",
  "Invalid sprint name",
  "Invalid sprint goal",
  "Invalid sprint dates",
  "Invalid sprint",
  "Invalid phase",
  "Invalid milestone",
  "Invalid baseline reason",
  "Invalid status name",
  "Invalid WIP limit",
  "Invalid status mapping",
  "Invalid switch reason",
  "Invalid event title",
  "Invalid event description",
  "Invalid event location",
  "Invalid event time",
  "Invalid event timezone",
  "Invalid event project",
  "Invalid event issue",
  "Invalid event attendees",
  "Invalid event patch",
  "Invalid event response",
  "Invalid insight range",
  "Invalid limit",
  "Invalid notification cursor",
  "Invalid notification limit",
  "Invalid notification before",
  "Invalid notification preferences",
  "Invalid timezone",
  "Invalid community slug",
  "Invalid community name",
  "Invalid community tagline",
  "Invalid community description",
  "Invalid community visibility",
  "Invalid community location",
  "Invalid community stage",
  "Invalid community topics",
  "Invalid community patch",
  "Invalid community role",
  "Invalid community search",
  "Invalid community cursor",
  "Invalid community limit",
  "Invalid request message",
  "Invalid request status",
  "Invalid decision",
  "Invalid post title",
  "Invalid post body",
  "Invalid post patch",
  "Invalid comment body",
  "Invalid post cursor",
  "Invalid post limit",
  "Invalid comment cursor",
  "Invalid comment limit",
  "Invalid report target",
  "Invalid report reason",
  "Invalid report details",
  "Invalid moderation action",
  "Invalid moderation reason",
]);

// Raised by the issue trigger when a concurrent writer filled the column first: the race fallback for
// the functions' own wip_limit_reached outcome.
function isWipLimitViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23514"
    && "message" in error && error.message === "Status WIP limit reached";
}

export interface MemberGuard {
  /** Resolves the session principal; sends 401 and returns null without a live session. */
  authenticate(request: FastifyRequest, reply: FastifyReply): Promise<Member | null>;
  /**
   * Runs work in a session-bound transaction. A session revoked between `authenticate` and the
   * database call is reported as 401 instead of a server error.
   */
  run<T>(request: FastifyRequest, reply: FastifyReply, member: Member, work: (client: PoolClient) => Promise<T>): Promise<T | undefined>;
}

export function createMemberGuard(pool: Pool): MemberGuard {
  return {
    async authenticate(request, reply) {
      reply.header("Cache-Control", "private, no-store");
      const tokenHash = readSessionTokenHash(request.headers.cookie);
      if (!tokenHash) {
        void problem(request, reply, 401, "Unauthorized", "unauthenticated", "No active session.");
        return null;
      }
      const principal = await loadSessionPrincipal(pool, tokenHash);
      if (!principal) {
        void problem(request, reply, 401, "Unauthorized", "session_expired", "Session expired or invalid.");
        return null;
      }
      if (!principal.emailVerified) {
        void emailUnverified(request, reply);
        return null;
      }
      return { userId: principal.userId, tokenHash };
    },

    async run(request, reply, member, work) {
      try {
        return await withSessionContext(pool, member.tokenHash, async (client) => {
          await client.query("SET LOCAL statement_timeout = '5s'");
          return work(client);
        });
      } catch (error) {
        if (databaseDenial(error) === "no_session") {
          void problem(request, reply, 401, "Unauthorized", "session_expired", "Session expired or invalid.");
          return undefined;
        }
        if (isInvalidParameter(error)) {
          void problem(request, reply, 400, "Bad Request", "invalid_input", invalidInputDetail(error, MEMBER_INPUT_ERRORS));
          return undefined;
        }
        if (isWipLimitViolation(error)) {
          void problem(request, reply, 409, "Conflict", "wip_limit_reached", "The target status is at its WIP limit.");
          return undefined;
        }
        throw error;
      }
    },
  };
}

/** 412 carrying the current representation so the client can reconcile. */
export function preconditionFailed(request: FastifyRequest, reply: FastifyReply, current: unknown) {
  return reply.code(412).type("application/problem+json").send({
    type: "about:blank",
    title: "Precondition Failed",
    status: 412,
    code: "version_mismatch",
    detail: "The resource changed since you loaded it.",
    instance: request.url,
    requestId: request.id,
    current,
  });
}

/** The If-Match version, or undefined after replying 428/400. */
export function requireVersion(request: FastifyRequest, reply: FastifyReply): number | undefined {
  const expected = parseIfMatch(request.headers["if-match"]);
  if (expected === null) {
    void problem(request, reply, 428, "Precondition Required", "precondition_required", "This request requires an If-Match header.");
    return undefined;
  }
  if (expected === "invalid") {
    void problem(request, reply, 400, "Bad Request", "invalid_if_match", "If-Match must be a single strong entity tag such as \"v1\".");
    return undefined;
  }
  return expected;
}
