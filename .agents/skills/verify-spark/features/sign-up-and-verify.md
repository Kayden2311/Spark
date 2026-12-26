# Sign up and verify email

Sign up lets a new visitor create an account, receive a single-use verification link by email, confirm ownership of the address, and enter the app (`US-A4`, `US-A6`).

## Sub-features

- `signup-create` creates an unverified account and redirects to `/verify-email`.
- `verify-email-send` delivers a confirmation email through the background worker and Mailpit.
- `verify-email-confirm` strips `#token=` from the URL, marks the address verified, and opens `/workspace`.

## How to get to it (user POV)

- Open `/signup`, fill name, email, and password (minimum 12 characters), and choose `Create account`.
- Open the emailed `/verify-email#token=...` link from the inbox (Mailpit locally).
- Choose `Continue` after seeing `Email confirmed`.

## Driving it with verify-spark

Preconditions:

- Lane is configured and free; PostgreSQL migrations match disk; Redis has an empty DB in `1..15`; Mailpit is reachable.
- Run `pnpm verify --lane <n> --journey 1`.

- **Submit sign-up.** Fill `Full name or founder handle`, `Work email`, and `Password`, then click `Create account`. The browser moves to `/verify-email` showing heading `Check your inbox`.
- **Fetch email link.** Poll Mailpit for `verify-<runId>-owner@spark.test` matching `/verify-email#token=<64-hex>` on the lane's `http://localhost:<webPort>` origin. The email arrives via the background worker.
- **Confirm email.** Navigate to the link. Heading `Email confirmed` appears and `#token=` is removed from `page.url()`.
- **Enter app.** Click `Continue`. Browser reaches `/workspace`. `GET /api/v1/me` returns `200` with matching `user.email` and `user.emailVerified === true`.
- **Proof.** Before/after screenshots `j1-01-signup-before.png`, `j1-02-verify-pending.png`, `j1-03-email-confirmed.png`, `j1-04-workspace-reached.png` and redacted API events in `summary.json`.

## Gotchas

- `POST /api/v1/auth/password/sign-up` is rate-limited to 5 per minute per IP. Each verification run uses its own Redis DB so repeated runs do not exhaust shared limits.
- Never screenshot the password in plain text or record the emailed `#token=` in evidence or logs.
- The worker polls every 2 seconds; wait up to 30 seconds for Mailpit delivery.
