# Hosting checklist

Status: **not started.** Nothing here is configured or verified on a hosting platform yet. Tick an item only after checking it on the real deployment.

The backend runs as three processes from one build (see [database schema: runtime access model](../architecture/database-schema.md) and the per-process variable table in [Spark_Core/README.md](../../Spark_Core/README.md#running-the-auth-process-in-production)):

| Process | Start command | Default port | Exposure |
| --- | --- | --- | --- |
| API | `pnpm --filter @spark/backend start` | 4000 | public |
| Auth | `pnpm --filter @spark/backend start:auth` | 4100 | private |
| Worker | `pnpm --filter @spark/backend start:worker` | none | no inbound traffic; outbound SMTP and PostgreSQL only |

## Auth process

- [ ] **Give each process only its own secrets.**
  - API: `DATABASE_URL` (`spark_app`) and `AUTH_SERVICE_URL` only.
  - Auth: `AUTH_DATABASE_URL` (`spark_auth`) only.
  - Worker: `WORKER_DATABASE_URL` (`spark_worker`) and the SMTP credentials only (see "Worker process").
  - No runtime process gets `MIGRATION_DATABASE_URL`; run migrations as a separate release step.
  - Each process refuses to start in production when it sees another process's database secret.
- [ ] **Allow only the API to reach the auth port.** Use a firewall rule, security group or network policy so that nothing else (including the public internet) can connect to port 4100. Nothing else authenticates the API to the auth process.
- [ ] **Put a TLS terminator in front of the auth process if it runs on another host.** The auth process listens on plain HTTP, and the API refuses a non-HTTPS `AUTH_SERVICE_URL` unless it points at loopback. The terminator must preserve the `X-Forwarded-For` header the API sends.
- [ ] **List the API hosts, and the terminator, in `AUTH_TRUSTED_PROXIES`.** The auth process uses this list to read the real client IP for sign-in rate limits. If an API host or the terminator is left out, all of its users share a single sign-in rate limit.

## OAuth sign-in (Google and GitHub)

- [ ] **Create one OAuth app per provider and per environment** (Google Cloud Console: OAuth client of type Web; GitHub: Settings, Developer settings, OAuth Apps). Register the redirect URI exactly as `${APP_BASE_URL}/api/v1/auth/oauth/<provider>/callback`, for example `https://app.example.com/api/v1/auth/oauth/google/callback` and `.../github/callback`. Staging and production use separate apps and separate secrets.
- [ ] **Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` on the auth process only.** The API and worker never hold them. A provider with no credentials is disabled and its button is hidden.
- [ ] **Set `APP_BASE_URL` on the auth and API processes.** Redirect targets and redirect URIs are built from configuration, never from request headers. `API_BASE_URL` is optional and defaults to `APP_BASE_URL`; set it only when the browser-facing `/api` origin differs from the app origin, and then the flow cookies (`spark_oauth`, `spark_oauth_signup`) and the session cookie must still reach the app: the callback has to land on the same origin that started the flow, and the session cookie it sets is the one the app reads.
- [ ] **Leave `OAUTH_MOCK` unset.** It enables a fake provider for development and tests; the auth process refuses to start with it in production, and the mock routes are not registered.
- [ ] **Make the browser reach `/api` on the app origin.** The start link is relative, so the flow cookie is set on the app origin, and the provider's callback must return to that origin (the Next.js rewrite in development, a same-origin `/api` route in production). Separate sites for the web app and the API do not work unless `API_BASE_URL` points at an origin that serves the same cookies. In development, browse at `http://localhost:3000`, not `127.0.0.1` (cookies are per host).
- [ ] **Use Redis 6.2 or later.** OAuth state and pending sign-ups are read and deleted with `GETDEL`.
- [ ] Verify after deploying: each provider button starts the provider consent screen, a new person lands on `/signup/oauth` and then in the app, a person with a password account can connect and disconnect a provider in Account settings, and the last sign-in method cannot be disconnected.

## Worker process

- [ ] **Keep `WORKER_DATABASE_URL` in the worker's secrets only.** The API and auth processes refuse to start in production when it is set, and the worker refuses `DATABASE_URL`, `AUTH_DATABASE_URL` and `MIGRATION_DATABASE_URL`. `spark_worker` can claim and settle outbox events and issue invitation tokens, so treat it like any other database secret.
- [ ] **Provision `SMTP_URL` with the provider's credentials as a worker-only secret, and make sure the connection is encrypted.** Use `smtps://` (implicit TLS, usually port 465) or `smtp://` on a port where the provider supports STARTTLS (usually 587). In production the worker sets nodemailer `requireTLS`, so a server without STARTTLS fails the send instead of falling back to plain text, and it rejects query options in `SMTP_URL`. Set `EMAIL_FROM` to an address on a domain with SPF and DKIM configured for the provider.
- [ ] **Know that the worker also sends the account emails** (confirm your email, reset your password). SMTP must be configured and verified before launch: without it, new sign-ups cannot verify their address and are locked out of every workspace page, and nobody can reset a password. Links are built from `APP_BASE_URL` and carry the token only in the URL fragment.
- [ ] **Set `APP_BASE_URL` to the public HTTPS web app URL.** Invitation links are built from it; the worker refuses a non-HTTPS value in production. The API process also needs it in production (it builds the OAuth rate-limit redirect) and refuses to start without it; the auth process needs it too (`API_BASE_URL` is optional and defaults to it).
- [ ] **Run a single worker instance**, or accept occasional duplicate emails. Claims use `SKIP LOCKED` and leases, so several workers never lose events, but delivery is at least once: an event whose lease expires mid-send can be sent again, and each send issues a new invitation link that replaces the previous one.
- [ ] **Do not deploy Mailpit.** It is the local development SMTP catcher only and keeps no messages across restarts.

## Web app

- [ ] **Set `SPARK_API_ORIGIN` to the address where the web server reaches the API, for `next build` as well as at run time.** The build fixes the target of the `/api` proxy. Without it, both use `http://127.0.0.1:4000`. Put the whole `frontend` folder on the server: `next start` reads `next.config.ts`, which imports from `src`.

## Time zone snapshot

- [ ] **Know that `spark.iana_timezones` is a snapshot taken when migration `0045` runs.** Time zone checks do not read `pg_catalog.pg_timezone_names` at runtime.
  - **When to refresh:** after any OS or PostgreSQL `tzdata` upgrade that adds, renames, or removes time zones (or when installing/removing `tzdata-legacy`), update `spark.iana_timezones` with a follow-up migration (or as `spark_owner` inside a maintenance step) so it matches the server's `pg_catalog.pg_timezone_names`.
  - **Restoring a backup on a server with fewer zones** (for example restoring a Windows dump onto Linux without `tzdata-legacy`, which omits `EST`): first check whether existing `users.timezone` or `calendar_events.timezone` rows hold names absent from the target server's `pg_catalog.pg_timezone_names`, then install the matching tzdata package or migrate those rows before refreshing `spark.iana_timezones` to match the target server.

## Rollout order

- [ ] **Run the database migrations first, then restart the API, auth and worker processes together.** Migrations `0042` and `0043` change the signatures of `auth_session_principal` and `auth_start_session` and add the account-security functions; `0044` adds the OAuth identity functions, so it must also run before the API and auth processes restart. Migration `0045` creates and populates `spark.iana_timezones` and replaces `spark.valid_timezone()` and `spark.validate_timezone()`, so run it before starting the new API build (which reads `spark.iana_timezones` in `GET /api/v1/workspaces/:workspaceId/calendar`). The new API and auth processes check for the credential functions at startup (the role probe needs all 19 credential functions) and refuse to start on an unmigrated database. The worker's probe also needs the account-email functions. Processes that are still running on the old build keep working for a while, but any old process that restarts after the migration fails its probe, so restart all three on the new build in one step.

## Verify after deploying

- [ ] `GET /health` returns 200 on the API, and on the auth process from inside the private network only.
- [ ] Sign-up, sign-in, `/me` and sign-out work through the public API URL.
- [ ] Connecting to the auth port from outside the private network fails.
- [ ] Two clients from different IPs get separate sign-in rate limits.
- [ ] A new sign-up receives the confirmation email with an HTTPS `/verify-email#token=...` link and confirming it opens the workspace; "Forgot password" sends a reset email for a real address and nothing for an unknown one (same screen for both).
- [ ] The worker logs `Worker started`, and an invitation sent through the API arrives in a real inbox with an HTTPS accept link.

## Follow-ups to consider

- mTLS between the API and the auth process if network policy alone is not enough.
- A per-account sign-in attempt limit (today the limits are per client IP only).
