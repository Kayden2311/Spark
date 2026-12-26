# Accounts and sessions

Who can sign in, and what a session proves. Stories: US-A1 to US-A9. How to read the tables: [AGENTS.md](../../AGENTS.md#evidence-words).

**Code:** `src/routes/auth-credentials.ts`, `src/routes/account-credentials.ts`, `src/routes/oauth.ts`, `src/routes/oauth-identities.ts` and, in development only, `src/routes/oauth-mock.ts` (auth process); `src/routes/auth-proxy.ts` and `src/routes/auth.ts` (API). **Screens:** `/signup`, `/signup/oauth`, `/login`, `/verify-email`, `/forgot-password`, `/reset-password`, `/settings/account`.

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
| ACC-9 | Only the auth process may read credentials. The public API forwards sign-up, sign-in and every other account request to it. | `spark_auth`, `registerCredentialRoutes` | "authenticates only through the login role" |
| ACC-10 | Limits per client address: 5 sign-ups and 10 sign-ins a minute. | `CREDENTIAL_RATE_LIMITS` | none |
| ACC-11 | An account must confirm its email before it can use workspaces, take part in communities or work as staff. Until then it reads communities like a visitor. | `session_actor`, `email_unverified` | "gates new accounts until they verify", "asks accounts from before the gate to verify too, and never joins a provider account to an unproven address" |
| ACC-12 | A confirmation link works once and for 24 hours. Asking for a new one stops the older ones. | `auth_verify_email`, `auth_request_email_verification` | "queues a 24 hour verification token at registration and issues it single use", "consumes the first verification token when another is requested" |
| ACC-13 | An emailed workspace invitation confirms the address it was sent to, and no other. | `auth_verify_email_by_invitation` | "verifies the primary email from an invitation token only on an exact email match for a pending unexpired invitation" |
| ACC-14 | A request to reset a password gets the same answer whether or not the account exists. | `auth_request_password_reset` | "answers the same 202 and calls the database once for known and unknown emails" |
| ACC-15 | A reset link works once and for 1 hour. Using it ends every session of the account and signs nobody in. | `auth_reset_password` | "resets a password once, revokes every session and verifies the email" |
| ACC-16 | Changing a password needs the current one and ends every other session. An account without a password sets its first one. | `wrong_password`, `auth_change_password` | "requires the current password when one exists", "changes a password and revokes only the other sessions" |
| ACC-17 | People see and end only their own sessions. | `auth_list_sessions`, `auth_revoke_session_by_id` | "lists and revokes only the caller's own sessions" |
| ACC-18 | A Google or GitHub account is recognized by its subject. The first time, it joins an existing account only when the provider and Spark have both verified the same address. | `auth_oauth_sign_in` | "links a verified provider email to a verified Spark primary email and signs in (rule 2)", "never links by an unverified Spark email (takeover case) and creates nothing" |
| ACC-19 | Signing up through a provider needs an address the provider has verified, and the person confirms the profile first. | `auth_oauth_create_account` | "refuses to create an account for an unverified or missing provider email, leaving no user, identity or session" |
| ACC-20 | A person connects at most one account of each provider, after confirming their own email. | `auth_oauth_link`, `auth_identities_user_provider_key` | "links from settings under the one-identity-per-provider rule", "refuses to link from an account whose primary email is unverified (no pre-account takeover)" |
| ACC-21 | The last way to sign in cannot be disconnected. | `auth_oauth_unlink` | "serializes concurrent unlinks so one sign-in method always remains" |
| ACC-22 | After signing in through a provider, the browser goes only to a page of Spark. | `safeReturnTo` | "rejects off-site returnTo values before storing them" |
| ACC-23 | The development sign-in provider does not exist in production. | `OAUTH_MOCK` | "refuses the mock provider when NODE_ENV is production, even if the flag is set" |
| ACC-24 | Confirmation emails are limited to 3 an hour and password changes to 5 in 10 minutes per person; reset requests to 3 an hour per email address. | `RESEND_USER_LIMIT`, `CHANGE_PASSWORD_USER_LIMIT`, `FORGOT_EMAIL_LIMIT` | "shares one resend bucket (3/hour) across a user's sessions, with Retry-After and no-store", "shares one change-password bucket (5 per 10 minutes) across a user's sessions", "limits per email with a hashed Redis key and never stores the raw address" |
| ACC-25 | Only a `401` answer clears the session in the browser. A `429`, `5xx` or network failure from `GET /api/v1/me` keeps a signed-in person signed in; on initial load, before Spark knows who the visitor is, protected routes show an error with a retry button instead of redirecting to `/login` or showing protected content, while public and auth-link routes stay mounted. | `AuthProvider` | "clears the signed-in user when refreshSession returns 401", "proceeds to signed-out redirect when retry after initial 500 returns 401" |

## Approved, not built

- Sign-up stops saying that an email is already registered (user decision, 2026-12-25). Email verification, which it was waiting for, exists now, but sign-up still signs the person in at once, so there is nothing neutral to answer. Until that changes the code answers `409 email_already_exists`.
