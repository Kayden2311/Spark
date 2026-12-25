import type { SessionPrincipal } from "../infrastructure/database/session.js";

/**
 * The response body for a freshly signed-in account: user, active workspace and memberships. Used by password sign-in
 * and OAuth sign-up so both answer in the same shape. `email` overrides the principal's primary email when the
 * caller already holds the normalized address it signed in with.
 */
export function principalBody(principal: SessionPrincipal, email: string = principal.email) {
  return {
    user: {
      id: principal.userId,
      email,
      displayName: principal.displayName,
      avatarUrl: principal.avatarUrl,
      role: principal.platformRoles[0] ?? principal.workspaces[0]?.role ?? "member",
      platformRoles: principal.platformRoles,
      emailVerified: principal.emailVerified,
    },
    workspace: principal.workspaces[0] ?? null,
    workspaces: principal.workspaces,
    platformRoles: principal.platformRoles,
  };
}
