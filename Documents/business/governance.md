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
| GOV-9 | Staff do not dismiss reports about their own content, keep it, or show it again. Another staff member decides. Hiding it themselves is fine, once: reports that arrive afterwards stay open. | `staff_resolve_report`, `own_content` | "keeps staff from clearing reports on their own content", "keeps staff from closing reports on their own content that the community hid" |
| GOV-10 | When staff hide content, every open report on it is resolved, each with its own record. Dismissing or keeping closes one report. | `staff_resolve_report`, `moderation_actions` | "closes every open report when staff hide content" |
| GOV-11 | What staff hid, only staff show again, from any resolved report on it. It is a decision of its own: "keep" on a report a colleague closed changes nothing. The community cannot. | `staff_resolve_report`, `show_again`, `ws_moderate_content`, `hidden_by_staff` | "lets only staff show again what staff hid" |
| GOV-12 | Nobody who belongs to the advertiser's workspace, even while suspended there, approves or rejects its campaign. | `staff_review_campaign`, `own_workspace` | "refuses a campaign review by someone from the advertiser's workspace" |

GOV-9 to GOV-12 were decided on 2026-12-25. With a single staff member, a report on that person's content waits for the community's moderators, and their own workspace's campaigns wait for a second staff member.

## Not built

- Staff act on content only through a report. They cannot hide something nobody reported, and once its reports are closed they cannot show again what the community hid.
- `/admin/reports` does not mark what the staff member wrote. It still offers every decision, and the API refuses all but hiding what is still visible (`own_content`, GOV-9).
- Staff access has no second factor.
