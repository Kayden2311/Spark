# Accounts and sessions

Who can sign in, and what a session proves. Stories: US-A1 to US-A5. How to read the tables: [CLAUDE.md](../../CLAUDE.md#evidence-words).

**Code:** `src/routes/auth-credentials.ts` (auth process), `src/routes/auth-proxy.ts` and `src/routes/auth.ts` (API). **Screens:** `/signup`, `/login`.

## Rules

| ID | Rule | Enforced by | Tested by |
| --- | --- | --- | --- |
| ACC-1 | Sign-up creates an account and signs the person in. It never creates a workspace. | `auth_register_password` | "registers without creating a workspace" |
| ACC-2 | One account per email address, compared in lower case. | `user_emails_normalized_email_key` | "maps only the duplicate-email constraint to 409" |
| ACC-3 | A password has at least 12 characters and is stored only as an Argon2id hash. | `minLength: 12`, `hashPassword` | "stores a real Argon2id hash and rejects plaintext" |
| ACC-4 | A wrong password and an unknown email give the same `401`, at a comparable cost in time. | `getDummyHash` | "returns the same 401 for unknown emails and wrong passwords" |
| ACC-5 | "This account is suspended" is said only after the password is proven. | `account_suspended` | none |
| ACC-6 | Signing in ends the session the browser presented and starts a new one. | `auth_revoke_session`, `startSession` | "revokes the presented session and issues a new one on sign-in" |
| ACC-7 | A session counts only while it is not revoked, not expired, and its user is active and not deleted. The database checks this on every request. | `session_actor` | "gives revoked and expired sessions no workspace rows" |
| ACC-8 | Only the hash of a session token is stored. | `hashSessionToken` | none |
| ACC-9 | Only the auth process may read credentials. The public API forwards sign-up and sign-in to it. | `spark_auth`, `registerCredentialRoutes` | "authenticates only through the login role" |
| ACC-10 | Limits per client address: 5 sign-ups and 10 sign-ins a minute. | `CREDENTIAL_RATE_LIMITS` | none |

## Approved, not built

- Email verification is required before a new account can use Spark (user decision, 2026-11-19). Until then every address is unverified, and mail can reach someone who never confirmed it.
- Sign-up stops saying that an email is already registered (user decision, 2026-12-25). It comes together with email verification: today sign-up signs the person in at once, so there is nothing neutral to answer. Until then the code answers `409 email_already_exists`.
- Password reset, change password, seeing and ending sessions, sign-in with Google or GitHub, and linking them. `/forgot-password` and the provider buttons on `/login` are placeholders.
- Plans: [account security](../plans/2026-11-19-phase3-a1-account-security.md), [OAuth](../plans/2026-11-19-phase3-a2-oauth.md).
