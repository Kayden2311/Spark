# Workspaces, members and invitations

A workspace is a team's private space and the tenant boundary: its id is `tenant_id` everywhere in the database. Stories: US-E1 to US-E3.

**Code:** `src/routes/workspace/workspaces.ts`, `src/routes/workspace/members.ts`, `src/routes/workspace/invitations.ts`. **Screens:** `/onboarding`, `/w/[slug]`, `/w/[slug]/members`, `/invitations/accept`.

## Who may do what

| Action | Owner | Admin | Member |
| --- | :---: | :---: | :---: |
| Rename the workspace, create projects, host communities | yes | yes | no |
| Invite, resend or revoke a **member** invitation; remove a plain member | yes | yes | no |
| Invite, resend or revoke an **admin** invitation; remove an admin or owner | yes | no | no |
| Change roles | yes | no | no |
| Leave | yes, unless the last owner | yes | yes |

## Rules

| ID | Rule | Enforced by | Tested by |
| --- | --- | --- | --- |
| WSP-1 | A workspace and its first owner are created together or not at all. | `ws_create_workspace` | "creates a workspace with its owner atomically" |
| WSP-2 | An active workspace always has an active owner. The last one cannot leave, be removed or be demoted. | `ws_remove_member`, `ws_set_member_role`, `check_workspace_owner` | "protects the last owner" |
| WSP-3 | A person owns at most 20 active workspaces. | `too_many_workspaces` | "creates a workspace with its owner atomically" |
| WSP-4 | The address (slug) is unique, 3 to 40 characters, lower-case letters, digits and inner hyphens. The name has 1 to 80 characters. | `slug_taken`, `ws_create_workspace` | "creates a workspace with its owner atomically" |
| WSP-5 | Members of one workspace never see another one. A foreign or unknown id gives the same `404`. | `session_workspace_ids` | "isolates tenants and clears pooled context after commit and rollback" |
| WSP-6 | An invitation is for one email address, works once and expires after 7 days. | `ws_accept_invitation`, `ws_create_invitation` | "accepts once under concurrency" |
| WSP-7 | Only the account whose primary email matches can accept. Another account gets `403` with the masked address, and the invitation stays pending. | `recipient_mismatch` | "accepts only for the invited account" |
| WSP-8 | Accepting again as the same member succeeds and changes nothing. | `alreadyMember` | "reports alreadyMember with 200" |
| WSP-9 | The invitation link is never stored or returned by the API: the worker makes the token when it sends the email and stores only its hash. Resending kills the old link. | `worker_issue_invitation_token` | "sends one invitation email with a fresh token whose hash it stores" |
| WSP-10 | One pending invitation per email and workspace, and at most 100 pending in total. | `invitation_pending`, `too_many_invitations` | "caps pending invitations per workspace" |
| WSP-11 | Someone who left can be invited back. A suspended member cannot accept. | `membership_suspended`, `ws_accept_invitation` | "accepts only for the invited account" |
| WSP-12 | When a member leaves, projects they led lose their lead. Their tasks stay assigned to them. | `ws_remove_member` | "clears the project lead when the lead is removed" |
| WSP-13 | Changes to members, roles, invitations and the workspace name are written to the workspace audit log in the same transaction. | `record_workspace_audit` | "invites, previews, revokes and expires invitations" |

## Conflicts

- **Second invitation for the same email.** UC-14 said the pending one is returned. The code answers `409 invitation_pending`, and the members screen is built for that. The code is treated as right.

## Not built

- No screen or endpoint suspends a membership, archives a workspace or shows the workspace audit log. The states exist in the database only.
- Teams, startup profiles and startup connections have tables but no feature.
