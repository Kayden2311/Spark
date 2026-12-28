---
name: verify-spark
description: Drive the real Spark web app, API, auth service, background worker, and Mailpit through Playwright using an installed Chrome or Edge browser. Use to verify end-to-end Spark flows, confirm UI changes, or run pre-merge checks on a dedicated worktree lane.
---

# Verify Spark

`verify-spark` drives the real running Spark stack through an installed Chrome or Edge browser (never downloads browsers) and stores redacted proof outside the repository. It supports any worktree lane (`1` to `8`) prepared with `node scripts/lane.mjs <n>`.

Read the [feature map](./features/README.md) before driving a flow.

## Launch

Run from `Spark_Core` inside a lane-configured worktree:

```bash
pnpm verify --lane <n>
```

To run one journey (prerequisites run automatically inside the same run):

```bash
pnpm verify --lane <n> --journey <1|2|3|4|5>
```

Options:

- `--lane <1-8>` (required): uses web `3000+10n`, API `4000+10n`, auth `4100+10n`. Lane 9 is omitted because port `4190` is refused by Node `fetch` (`bad port`). Refuses to run if any lane port is already occupied or if `.env` / `frontend/.env.local` do not match the lane.
- `--expect-commit <sha>`: fails if `git rev-parse HEAD` does not match the expected commit.
- `--evidence-dir <path>`: absolute output folder outside the repository (default: `<os.tmpdir()>/spark-verify/<runId>`). Any path inside the repo is refused.
- `--headed`: shows the browser window during debugging.
- `--browser <path>`: explicit Chrome or Edge executable path (or set `VERIFY_BROWSER_PATH`).

Preconditions before launching:

- Local PostgreSQL running with all disk migrations applied (`Spark_Core/backend/drizzle/`). The runner checks hashes and timestamps inside a read-only transaction and never migrates, seeds, or resets.
- Seeded staff account `admin@spark.app` (or `VERIFY_STAFF_EMAIL` / `VERIFY_STAFF_PASSWORD`) exists, is active, verified, and holds content moderation and audit log roles.
- Local Redis reachable with at least one empty database in `1..15`. DB `0` is never used.
- Local Mailpit reachable at `http://127.0.0.1:8025` (or `VERIFY_MAILPIT_URL`).

Startup sequence managed by `verify/runtime.mjs`:

1. Reserves an empty Redis DB in `1..15` with an exclusive `verify:spark:lock` key (`NX EX 1800`) and verifies `DBSIZE === 1`.
2. Spawns `auth`, `api`, `worker`, and `web` directly via `process.execPath` (no shell wrapper).
3. Waits until `/health` on auth and API and `/login` on `web` return HTTP `2xx` (redirects are rejected), and worker logs `"msg":"Worker started"`.
4. Confirms all four processes remain alive before starting Playwright.

Teardown runs in `finally` and on `SIGINT`/`SIGTERM`: stops only the exact spawned process trees (`taskkill /PID <pid> /T /F` on Windows, negative PID process group on POSIX), verifies lock ownership on the reserved Redis DB before flushing only that DB, and confirms the lane ports are free.

## Doctor

Read-only check before a run (verifies commit, lane port state, database migrations, seeded staff roles, Redis availability, and Mailpit HTTP response without spawning servers or modifying data):

```bash
pnpm verify --lane <n> --doctor
```

To confirm an already-running lane responds on web, API, and auth:

```bash
pnpm verify --lane <n> --doctor --expect-running
```

## Drive

Every journey uses real UI interactions via accessible roles and labels (`getByRole`, `getByLabel`). API calls in `verify/journeys.mjs` only verify persisted outcomes or play the second teammate in the version-conflict check (Journey 3).

Each run generates disposable accounts and entities prefixed with `verify-<runId>`:

- Owner: `verify-<runId>-owner@spark.test`
- Member: `verify-<runId>-member@spark.test`
- Workspace: `verify-<runId>`
- Project: `Verify Board <runId>` (`VB`)
- Community: `verify-<runId>-circle`

Mailpit is queried by recipient address without clearing other emails. Links are verified to match the lane's `http://localhost:<webPort>` origin before navigation.

## Evidence

Proof is written outside the repository to `<os.tmpdir()>/spark-verify/<runId>/` (or `--evidence-dir`):

- `summary.json`: run ID, commit SHA, dirty flag, lane, reserved Redis DB, spawned PIDs, browser path, duration, cleanup status, and per-journey pass/fail status, steps, redacted API responses, console errors, page errors, and (on failure) redacted `serviceErrorLogs`.
- `screenshots/*.png`: before/after screenshots for each key action, plus `fail-<actor>.png` on failure.
- `logs/`: written when a journey fails, a fatal error occurs, or a run records page errors or 5xx responses. Contains up to 200 redacted error log lines per service (`auth`, `api`, `worker`, `web`) as `<journeyId>-<service>-errors.log` (captured at the moment a journey fails) and `<service>-errors.log` (captured on fatal/run-level failure). Captures `stderr`, Pino lines with `level >= 40` or `err`/`error`, and Next.js/plain-text error lines.

Redaction rules (`verify/evidence.mjs`):

- Strips keys matching `password`, `passwd`, `token`, `secret`, `cookie`, `authorization`, `api_key`/`apiKey`, `csrf`, and `hash` (camelCase, snake_case, or prefixed such as `AUTH_SECRET=`) in JSON objects, Node-printed objects (`password: 'x'`, `SECRET: "x"`, and unquoted `token: x`), HTTP headers (`Authorization`, `Cookie`, `Set-Cookie`, `X-API-Key`, `X-CSRF-Token`), and key=value assignments including parenthesized `(token=x)` and query/form params (`code=`, `token=`, etc.).
- Redacts URL `#fragment` values (including `#token=`), URL-encoded query/fragment params (`%3Ftoken%3Dx`, `%26access_token%3Dx`, `%23token%3Dx`, `%3Fcode%3Dx`), `Bearer` and `Basic` credentials, URI passwords (including passwords containing `@`, such as `postgresql://u:p@ss@host`), and 40+ char hex strings.
- Never clicks "Show password" and only screenshots `/verify-email` and `/invitations/accept` after verifying `#token=` was stripped from the address bar.
- Never prints or stores passwords or email link tokens in stdout or evidence files.

## Cleanup

Cleanup kills only the process trees spawned by this run (`SparkRuntime.stop()`), never by process name (`node.exe`, `chrome.exe`). It flushes only the single Redis DB in `1..15` whose `verify:spark:lock` matches the run's ID. Evidence files are never removed during cleanup.

## Helpers

- `Spark_Core/verify/cli.mjs`: CLI entry point invoked by `pnpm verify`.
- `Spark_Core/verify/env.mjs`: CLI flag parsing, lane `.env` validation, browser detection, git state, evidence path guard, port checks, HTTP readiness polling.
- `Spark_Core/verify/preflight.mjs`: read-only doctor checks (commit, ports, migrations, staff roles, Redis, Mailpit).
- `Spark_Core/verify/runtime.mjs`: Redis DB lock/release, direct process spawn, health/log readiness, cross-platform tree kill.
- `Spark_Core/verify/evidence.mjs`: redaction and `summary.json` / screenshot recording.
- `Spark_Core/verify/journeys.mjs`: the five mapped user journeys.
