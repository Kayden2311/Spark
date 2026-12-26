# Workspace invitations

Workspace invitations let an owner create a workspace, email a single-use invitation link, and let another person sign up from that link and join (`US-E2`, `US-E3`).

## Sub-features

- `workspace-create` creates a `verify-<runId>` workspace via `/onboarding`.
- `invite-send` sends a pending invitation email via the worker without returning the token from the API.
- `invite-accept-signup` lets an invited outsider sign up through the link, auto-verify their email, and join the workspace.

## How to get to it (user POV)

- Verified owner opens `/onboarding` to create a workspace, then opens `/w/<slug>/members` and clicks `Invite people`.
- Invitee opens the emailed `/invitations/accept#token=...` link, selects `Create account`, completes sign-up, and clicks `Join <workspace>`.

## Driving it with verify-spark

Preconditions:

- Verified owner session (Journey 1 runs automatically first).
- Run `pnpm verify --lane <n> --journey 2`.

- **Create workspace.** On `/onboarding`, fill `Workspace name` and `Workspace address` with `verify-<runId>`, click `Create workspace`. Redirects to `/w/verify-<runId>/projects/new?first=1`.
- **Send invitation.** On `/w/verify-<runId>/members`, click `Invite people`, fill `Email address` with `verify-<runId>-member@spark.test`, click `Send invitation`. Dialog shows `Invitation on its way`, and the email appears under pending invitations after closing the dialog.
- **Accept as new user.** Poll Mailpit for `/invitations/accept#token=<64-hex>` sent to the invitee. Open it in a separate browser context. Verify heading `Join verify-<runId>` and confirm `#token=` was stripped from the URL.
- **Sign up and join.** Click `Create account`, complete `/signup?redirect=%2Finvitations%2Faccept`, return to `/invitations/accept`, and click `Join verify-<runId>`. Browser lands on `/w/verify-<runId>`.
- **Confirm membership.** `GET /api/v1/workspaces/<id>/members` as owner shows 2 active members: the owner with `role === "owner"` and the invitee with `role === "member"`. `GET /api/v1/me` as invitee confirms matching `user.email` and `user.emailVerified === true`. `GET /api/v1/workspaces/<id>/invitations` as invitee returns `403 insufficient_role`.
- **Proof.** Screenshots `j2-01` through `j2-05` plus redacted API events in `summary.json`.

## Gotchas

- `POST /api/v1/workspaces` is rate-limited to 5 per hour per IP; isolated Redis DBs prevent cross-run blocking without loosening limits.
- Owner and invitee must use separate browser contexts so their session cookies do not overwrite each other.
- Accepting an invitation auto-verifies the matching email address (`US-A6`). Do not skip checking `emailVerified === true`.
