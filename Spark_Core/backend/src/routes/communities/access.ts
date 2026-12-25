import type { FastifyReply, FastifyRequest } from "fastify";
import type { PoolClient } from "pg";

import { communityNotFound, problem, workspaceNotFound, type Mapped } from "../responses.js";
import { idsIn } from "../schemas.js";
import type { Member, MemberGuard } from "../workspace/guard.js";

export const accessDenied: Mapped = [403, "Forbidden", "insufficient_role", "Your role in this community does not allow this."];

export const communityParams = idsIn("communityId");

// The community read functions (0031) raise these exact errors; any other P0002/42501 stays a 500.
function readDenial(error: unknown): Mapped | null {
  if (typeof error !== "object" || error === null || !("code" in error) || !("message" in error)) return null;
  if (error.code === "P0002" && error.message === "Community not found") return communityNotFound;
  if (error.code === "P0002" && error.message === "Workspace not found") return workspaceNotFound;
  if (error.code === "42501" && error.message === "Community access denied") return accessDenied;
  return null;
}

/**
 * guard.run plus the community read errors: a hidden or unknown community answers 404 and a visible one
 * without the needed standing 403. Returns undefined once a response was sent.
 */
export async function runCommunity<T>(
  guard: MemberGuard,
  request: FastifyRequest,
  reply: FastifyReply,
  member: Member,
  work: (client: PoolClient) => Promise<T>,
): Promise<T | undefined> {
  try {
    return await guard.run(request, reply, member, work);
  } catch (error) {
    const mapped = readDenial(error);
    if (!mapped) throw error;
    void problem(request, reply, ...mapped);
    return undefined;
  }
}
