# Report and staff moderation

A non-author can report a post, a platform staff member can hide it with a required reason from `/admin/reports`, and the action appears in `/admin/audit` (`US-G1`, `US-G2`, `US-G3`).

## Sub-features

- `content-report` submits a `spam` report against another user's post.
- `staff-hide-report` decides the open report in `/admin/reports` with a reason and hides the post.
- `hidden-enforcement` ensures the hidden post returns `404` to the non-moderator author.
- `audit-log-record` confirms the append-only audit entry with matching target ID and reason in UI and API.

## How to get to it (user POV)

- Non-author opens `/communities/<slug>`, opens the post's `More actions` menu, chooses `Report`, selects a reason, and clicks `Send`.
- Staff signs in at `/login`, opens `/admin/reports`, selects the report, clicks `Hide content`, enters a reason, and confirms.
- Admin staff opens `/admin/audit` to confirm the decision, actor, target, and reason.

## Driving it with verify-spark

Preconditions:

- Private community containing a post authored by `Verify Outsider` (Journeys 1, 2, and 4 run automatically first).
- Seeded staff account `admin@spark.app` (verified active with content moderation and audit log roles).
- Run `pnpm verify --lane <n> --journey 5`.

- **Refuse regular user.** As `Verify Member` (no platform role), confirm `GET /api/v1/admin/reports` and `GET /api/v1/admin/audit-logs` both return `403 insufficient_permissions`. Navigate to `/admin` and assert `This area is for Spark staff` is shown with no `Admin sections` navigation and no `#admin-main`.
- **Report post.** As owner (not the post author), open `More actions for <postTitle>`, click `Report`, choose `Spam`, fill `Details (optional)`, click `Send`. Capture `201` and `report.id`, verify `Thanks — moderators will review this.`.
- **Decide as staff.** In a separate browser context, sign in as `admin@spark.app` and open `/admin/reports`. Locate `#report-<reportId>` (clicking `Load more` if needed), select it, click `Hide content`, enter `Verified moderation check <runId>`, and confirm. Assert `POST /api/v1/admin/reports/<reportId>/actions` returns `200` and toast `Content hidden and its open reports resolved.` appears.
- **Verify hidden post.** As the post author (`outsiderPage`), call `GET /api/v1/posts/<postId>` and assert HTTP `404`, and call `GET /api/v1/communities/<id>/posts` to confirm the hidden post is absent while the owner's unreported post remains visible.
- **Verify audit log.** Open `/admin/audit` and wait for `Verified moderation check <runId>` to be visible. Confirm `GET /api/v1/admin/audit-logs?targetId=<reportId>` returns an entry with matching `reason`, `target.id`, `action === "report.hide"`, and `actor.id` matching the signed-in staff user from `GET /api/v1/me`.
- **Proof.** Screenshots `j5-00` through `j5-05` and redacted API events in `summary.json`.

## Gotchas

- Reporting your own post returns `409 own_content`, so the owner reports the invitee's post.
- A `content_moderator`-only account cannot open `/admin/audit`; the staff account must also hold `platform_admin` or `super_admin` (`admin@spark.app` holds both).
- Never record the staff password or session cookies in evidence files.
