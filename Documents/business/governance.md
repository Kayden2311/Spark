# Spark staff and platform governance

Staff roles are global and separate from workspace and community roles. Stories: US-G2, US-G3, US-H1 to US-H4.

**Code:** `src/routes/admin`. **Screens:** `/admin` and its sections. Accounts to test each role: [admin-test-accounts.md](../admin-test-accounts.md).

## Who may do what

| Action | super_admin | platform_admin | community_moderator | content_moderator | campaign_moderator |
| --- | :---: | :---: | :---: | :---: | :---: |
| Grant and revoke staff roles | yes | no | no | no | no |
| Suspend and restore users; read users, billing, analytics and the audit log | yes | yes | no | no | no |
| Feature, freeze, archive communities | yes | yes | yes | no | no |
| Resolve reports | yes | yes | no | yes | no |
| Review sponsored campaigns | yes | yes | no | no | yes |

## Rules

| ID | Rule | Enforced by | Tested by |
| --- | --- | --- | --- |
| GOV-1 | Every staff action needs a live session and an active role, checked again in the database. A revoked role stops working at once. | `require_platform_role` | "binds platform staff access to a live session holding the required role" |
| GOV-2 | Every staff action needs a reason of 3 to 500 characters and is written to an append-only audit log in the same transaction. | `platform_audit_events` | "records every governance action in an append-only audit log in the same transaction" |
| GOV-3 | Suspending a user ends all their sessions. Nobody suspends themselves. | `staff_set_user_status` | "binds platform staff access to a live session holding the required role" |
| GOV-4 | Only a super_admin acts on a super_admin or platform_admin. | `staff_set_user_status` | "protects admin-tier accounts, drops revoked roles at once and guards promotions of closed communities" |
| GOV-5 | At least one active super_admin always remains. | `last_super_admin` | "serializes super-admin suspension with role revocation" |
| GOV-6 | Only an active community can be featured. Freezing or archiving removes the feature; restoring starts from archived. | `staff_moderate_community`, `invalid_transition` | "records every governance action in an append-only audit log in the same transaction" |
| GOV-7 | A report is resolved once. | `staff_resolve_report`, `already_closed` | "applies governance writes with version bumps, state guards and audit records" |
| GOV-8 | Only a pending campaign is reviewed, and it is approved only while its community is live. | `staff_review_campaign`, `community_unavailable` | "serializes campaign approval with a concurrent community freeze" |

## Conflicts

Each was reproduced against the database on 2026-12-25 and is waiting for a decision.

- **Staff can clear reports about themselves.** CNT-10 stops a community moderator from doing that, but `staff_resolve_report` lets a staff member dismiss a report on their own post.
- **Staff hiding leaves other reports open.** CNT-9 resolves every open report on hidden content. Staff hiding through one report leaves the others on the same post in the queue.
- **A community can undo a staff decision.** After staff hide a post, the community's own owner or moderator can restore it, even when they wrote it (`ws_moderate_content`).
- **Campaign self-review.** [promotion-schema.md](../architecture/promotion-schema.md) says a reviewer who belongs to the advertiser's workspace is refused. `staff_review_campaign` accepts them.

## Not built

- Staff act on content only through an open report. Once its reports are closed, they can no longer hide or restore it.
- Staff access has no second factor.
