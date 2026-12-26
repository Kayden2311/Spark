# Spark verification map

This directory is the maintained source for verifying user-facing behavior in Spark through `verify-spark`. Read this index before running or extending a journey.

## Baseline preconditions

- Run inside a lane-configured worktree (`node scripts/lane.mjs <n>`, `n` from `1` to `9`).
- Keep PostgreSQL migrations current (`Spark_Core/backend/drizzle/`), Redis running with at least one empty DB in `1..15`, Mailpit listening on `http://127.0.0.1:8025`, and `admin@spark.app` seeded.
- Leave the lane's ports (`3000+10n`, `4000+10n`, `4100+10n`) free before running `pnpm verify --lane <n>`.
- Never drive an instance started by someone else. Run `pnpm verify --lane <n> --doctor` first if anything looks off.

## Driving conventions

- Drive every flow through real UI controls using accessible roles and labels (`getByRole`, `getByLabel`).
- Reserve API calls for verifying persisted state and simulating the second teammate in the version-conflict check.
- Create disposable accounts, workspaces, and communities prefixed with `verify-<runId>`. Never mutate existing user workspaces or clear Mailpit.
- Keep every run isolated on its own Redis database (`1..15`) so Spark's real rate limits remain intact without loosening.

## Proof and skip reporting

- Capture before and after screenshots for each key action, API responses, console errors, page errors, and the tested commit in `<os.tmpdir()>/spark-verify/<runId>/summary.json`.
- Redact passwords, tokens, cookies, and `#token=` fragments.
- Confirm side effects (API persistence, email delivery, hidden status, audit log entries) in addition to visible UI states.
- Report a missing precondition or failing journey directly. Never weaken assertions or skip a check to pass.
- Do not tick acceptance boxes in `Documents/product/business-coverage.md`: only a person accepts a story.

## Features

- [Sign up and verify email](./sign-up-and-verify.md) (`US-A4`, `US-A6`)
- [Workspace invitations](./workspace-invitations.md) (`US-E2`, `US-E3`)
- [Tasks and version conflicts](./tasks-and-conflicts.md) (`US-E4`, `US-E5`)
- [Private community and post](./private-community-and-post.md) (`US-C1`, `US-C2`, `US-D2`)
- [Report and staff moderation](./report-and-moderation.md) (`US-G1`, `US-G2`, `US-G3`)
