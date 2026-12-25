import type { Mapped } from "./responses.js";

/**
 * Every answer the writing functions in the database can give. This is the only place the API spells them out:
 * tests/database-contract.test.ts compares it with the migrations, and `answers` makes a route that forgets one
 * fail to compile.
 */
export const WRITE_OUTCOMES = {
  // Staff
  staff_grant_role: ["granted", "exists", "not_found"],
  staff_moderate_community: ["ok", "invalid_transition", "not_found"],
  staff_resolve_report: ["ok", "already_closed", "not_found", "not_hidden", "own_content"],
  staff_review_campaign: ["ok", "community_unavailable", "not_found", "not_pending", "own_workspace"],
  staff_revoke_role: ["revoked", "last_super_admin", "not_found"],
  staff_set_user_status: ["ok", "unchanged", "forbidden", "last_super_admin", "not_found", "self"],
  // Workspaces and members
  ws_accept_invitation: ["ok", "already_member", "invalid_invitation", "invitation_expired", "invitation_revoked", "invitation_used", "membership_suspended", "recipient_mismatch"],
  ws_create_invitation: ["ok", "already_member", "forbidden", "invitation_pending", "not_found", "too_many_invitations"],
  ws_create_workspace: ["ok", "slug_taken", "too_many_workspaces"],
  ws_remove_member: ["ok", "forbidden", "last_owner", "not_found"],
  ws_resend_invitation: ["ok", "forbidden", "not_found", "not_pending"],
  ws_revoke_invitation: ["ok", "forbidden", "not_found", "not_pending"],
  ws_set_member_role: ["ok", "forbidden", "last_owner", "not_found"],
  ws_update_workspace: ["ok", "forbidden", "not_found", "version_mismatch"],
  // Projects and tasks
  ws_create_issue: ["ok", "replayed", "idempotency_conflict", "invalid_assignee", "no_board", "not_found", "too_many_issues", "wip_limit_reached"],
  ws_create_project: ["ok", "forbidden", "invalid_lead", "key_taken", "not_found", "too_many_projects"],
  ws_update_issue: ["ok", "invalid_assignee", "not_found", "version_mismatch", "wip_limit_reached"],
  ws_update_project: ["ok", "forbidden", "invalid_lead", "not_found", "version_mismatch"],
  ws_update_status: ["ok", "forbidden", "name_taken", "not_found", "version_mismatch", "wip_below_occupancy"],
  // Planning
  ws_complete_sprint: ["ok", "forbidden", "invalid_carry_target", "not_active", "not_found", "version_mismatch"],
  ws_create_milestone: ["ok", "forbidden", "not_found"],
  ws_create_sprint: ["ok", "forbidden", "not_found"],
  ws_rebaseline_project: ["ok", "forbidden", "not_found", "version_mismatch"],
  ws_save_phases: ["ok", "forbidden", "not_found", "version_mismatch"],
  ws_start_sprint: ["ok", "already_active", "forbidden", "missing_dates", "not_found", "not_planned", "version_mismatch"],
  ws_switch_methodology: ["ok", "active_sprint", "forbidden", "not_found", "same_methodology", "version_mismatch", "wip_below_occupancy"],
  ws_update_milestone: ["ok", "forbidden", "not_found", "version_mismatch"],
  ws_update_sprint: ["ok", "forbidden", "not_editable", "not_found", "version_mismatch"],
  // Schedule and notifications
  ws_cancel_event: ["ok", "already_cancelled", "forbidden", "not_found", "version_mismatch"],
  ws_create_event: ["ok", "not_found"],
  ws_mark_notification_read: ["ok", "not_found"],
  ws_respond_event: ["ok", "cancelled", "not_found", "not_invited"],
  ws_set_notification_preferences: ["ok"],
  ws_update_event: ["ok", "cancelled", "forbidden", "not_found", "version_mismatch"],
  // Communities and content
  ws_add_community_member: ["ok", "already_member", "community_frozen", "forbidden", "not_found", "not_in_workspace"],
  ws_create_comment: ["created", "replayed", "community_frozen", "content_hidden", "idempotency_conflict", "not_a_member", "not_found"],
  ws_create_community: ["ok", "forbidden", "not_found", "slug_taken", "too_many_communities"],
  ws_create_post: ["created", "replayed", "community_frozen", "idempotency_conflict", "not_a_member", "not_found"],
  ws_decide_community_request: ["approved", "rejected", "already_decided", "community_frozen", "forbidden", "not_found"],
  ws_delete_comment: ["ok", "not_author", "not_found"],
  ws_delete_post: ["ok", "not_author", "not_found"],
  ws_join_community: ["joined", "already_member", "community_frozen", "membership_suspended", "not_found", "request_required"],
  ws_leave_community: ["ok", "last_owner", "not_found"],
  ws_moderate_content: ["ok", "unchanged", "forbidden", "hidden_by_staff", "not_found", "own_content"],
  ws_remove_community_member: ["ok", "forbidden", "last_owner", "not_found"],
  ws_report_content: ["reported", "already_reported", "not_found", "own_content"],
  ws_request_community_membership: ["requested", "already_pending", "already_member", "community_frozen", "join_instead", "membership_suspended", "not_found", "request_cooldown"],
  ws_set_community_role: ["ok", "forbidden", "last_owner", "not_found"],
  ws_update_comment: ["ok", "community_frozen", "content_hidden", "not_a_member", "not_author", "not_found", "version_mismatch"],
  ws_update_community: ["ok", "forbidden", "not_found", "version_mismatch"],
  ws_update_post: ["ok", "community_frozen", "content_hidden", "not_a_member", "not_author", "not_found", "version_mismatch"],
  ws_withdraw_community_request: ["ok", "not_found", "not_pending"],
} as const;

type WriteFunction = keyof typeof WRITE_OUTCOMES;
type OutcomeOf<Name extends WriteFunction> = (typeof WRITE_OUTCOMES)[Name][number];

export type Answer<Accepted extends string> = { refused: Mapped; outcome?: undefined } | { refused?: undefined; outcome: Accepted };
export type Answers<Accepted extends string> = (outcome: string | undefined) => Answer<Accepted>;

/**
 * Says what a route does with each answer of one database function: `accepted` answers go on, every other one has its
 * refusal. An answer outside the closed set throws, so it can never be reported as success.
 */
export function answers<Name extends WriteFunction, Accepted extends OutcomeOf<Name>>(
  name: Name,
  accepted: readonly Accepted[],
  refusals: Record<Exclude<OutcomeOf<Name>, Accepted>, Mapped>,
): Answers<Accepted> {
  const refused = new Map<string, Mapped>(Object.entries(refusals));
  return (outcome) => {
    const refusal = refused.get(outcome ?? "");
    if (refusal) return { refused: refusal };
    const known = accepted.find((candidate) => candidate === outcome);
    if (known === undefined) throw new Error(`Unexpected ${name} outcome: ${outcome ?? "none"}`);
    return { outcome: known };
  };
}
