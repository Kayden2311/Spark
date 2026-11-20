import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import type { Pool } from "pg";

import type { AuthConfig } from "../config.js";
import { createCodeVerifier, codeChallengeS256 } from "../modules/oauth/pkce.js";
import {
  oauthRedirectUri,
  type NormalizedProfile,
  type OAuthProvider,
  type OAuthProviderId,
} from "../modules/oauth/providers.js";
import {
  consumeOAuthState,
  consumePendingSignup,
  createOAuthState,
  createPendingSignup,
  discardOAuthState,
  readPendingSignup,
  safeReturnTo,
} from "../modules/oauth/state.js";
import {
  SESSION_TTL_SECONDS,
  loadSessionPrincipal,
  newSessionToken,
  parseCookies,
  readSessionTokenHash,
  toPrincipal,
  type PrincipalRow,
} from "../infrastructure/database/session.js";
import {
  OAUTH_CALLBACK_PATH,
  OAUTH_PROVIDERS_PATH,
  OAUTH_SIGNUP_COOKIE,
  OAUTH_SIGNUP_PATH,
  OAUTH_START_PATH,
  OAUTH_STATE_COOKIE,
  oauthRouteConfig,
} from "./oauth-routes-table.js";
import { principalBody } from "./principal-body.js";
import { clearOAuthCookie, clearSessionCookie, problem, setOAuthCookie, setSessionCookie } from "./responses.js";
import { invalidInputDetail, isInvalidParameter } from "./session-guard.js";

// The OAuth flow runs only in the auth process. Redirect targets are built from configuration (appBaseUrl and the
// provider's own endpoints), never from a request header or a client-supplied host. Codes, state values, cookie values
// and provider email addresses are never logged.

export const PROVIDER_ORDER: readonly OAuthProviderId[] = ["google", "github", "mock"];
const PROVIDER_NAMES: Record<OAuthProviderId, string> = { google: "Google", github: "GitHub", mock: "Mock" };

export type OAuthFailureCode =
  | "cancelled"
  | "state_invalid"
  | "provider_error"
  | "email_unverified"
  | "link_from_settings"
  | "account_suspended"
  | "identity_in_use"
  | "provider_already_linked";

/** Failures of a link flow that belong on the settings page; everything else goes to the login page. */
const SETTINGS_FAILURES: ReadonlySet<OAuthFailureCode> = new Set([
  "cancelled",
  "provider_error",
  "identity_in_use",
  "provider_already_linked",
  "email_unverified",
  "state_invalid",
]);

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const PRINCIPAL_COLUMNS = "user_id, display_name, avatar_url, email, platform_roles, workspaces, email_verified";

export function isProviderId(value: unknown): value is OAuthProviderId {
  return value === "google" || value === "github" || value === "mock";
}

/** Trimmed email when it has a plausible shape; null otherwise. */
export function cleanEmail(value: string | null | undefined): string | null {
  const email = value?.trim();
  return email && email.length <= 320 && EMAIL_SHAPE.test(email) ? email : null;
}

export interface OAuthRoutesOptions {
  /** Pool connected as the login-only role (spark_auth). */
  readonly pool: Pool;
  readonly redis: Redis;
  readonly config: AuthConfig;
  readonly providers: ReadonlyMap<OAuthProviderId, OAuthProvider>;
}

interface SignInRow extends Partial<PrincipalRow> {
  outcome: string;
}

export function registerOAuthRoutes(app: FastifyInstance, options: OAuthRoutesOptions): void {
  const { pool, redis, config, providers } = options;

  const noStore = (reply: FastifyReply) => reply.header("Cache-Control", "private, no-store");
  const appUrl = (path: string) => `${config.appBaseUrl}${path}`;
  const redirect = (reply: FastifyReply, url: string) => reply.code(302).header("Location", url).send();

  /** Leaves the flow with an error code: the state cookie and any stale signup cookie are cleared. */
  function fail(reply: FastifyReply, code: OAuthFailureCode, intent: "signin" | "link" = "signin") {
    clearOAuthCookie(reply, OAUTH_STATE_COOKIE);
    clearOAuthCookie(reply, OAUTH_SIGNUP_COOKIE);
    const settings = intent === "link" && SETTINGS_FAILURES.has(code);
    return redirect(reply, appUrl(`${settings ? "/settings/account" : "/login"}?oauth_error=${code}`));
  }

  function signupExpired(request: FastifyRequest, reply: FastifyReply) {
    clearOAuthCookie(reply, OAUTH_SIGNUP_COOKIE);
    return problem(request, reply, 410, "Gone", "signup_expired", "This sign-up has expired. Start again from the sign-in page.");
  }

  // GET /api/v1/auth/oauth/providers
  app.get(OAUTH_PROVIDERS_PATH, { config: oauthRouteConfig("GET", OAUTH_PROVIDERS_PATH) }, async (_request, reply) => {
    noStore(reply);
    return {
      // The mock provider appears only where it is enabled.
      items: PROVIDER_ORDER.filter((id) => id !== "mock" || providers.has("mock")).map((id) => ({ id, name: providers.get(id)?.name ?? PROVIDER_NAMES[id], enabled: providers.has(id) })),
    };
  });

  // GET /api/v1/auth/oauth/:provider/start
  app.get(
    OAUTH_START_PATH,
    { config: oauthRouteConfig("GET", OAUTH_START_PATH) },
    async (request: FastifyRequest<{ Params: { provider: string }; Querystring: { intent?: unknown; returnTo?: unknown } }>, reply) => {
      noStore(reply);
      // A top-level navigation: every refusal ends on a page of the web app, never on raw JSON.
      const requested = request.query.intent ?? "signin";
      const intent = requested === "link" ? "link" : "signin";
      const provider = isProviderId(request.params.provider) ? providers.get(request.params.provider) : undefined;
      if (!provider || (requested !== "signin" && requested !== "link")) return fail(reply, "provider_error", intent);

      let linkSessionHash: string | undefined;
      if (intent === "link") {
        const hash = readSessionTokenHash(request.headers.cookie);
        // Without a live session there is no settings page to return to: sign in first.
        if (!hash) return fail(reply, "state_invalid");
        if (!(await loadSessionPrincipal(pool, hash))) {
          clearSessionCookie(reply);
          return fail(reply, "state_invalid");
        }
        linkSessionHash = hash.toString("hex");
      }

      const codeVerifier = createCodeVerifier();
      const { state, cookieValue } = await createOAuthState(redis, {
        provider: provider.id,
        codeVerifier,
        intent,
        returnTo: safeReturnTo(request.query.returnTo),
        ...(linkSessionHash ? { linkSessionHash } : {}),
      });
      setOAuthCookie(reply, OAUTH_STATE_COOKIE, cookieValue);
      return redirect(reply, provider.authorizeUrl({ state, codeChallenge: codeChallengeS256(codeVerifier), redirectUri: oauthRedirectUri(config, provider.id) }));
    },
  );

  // GET /api/v1/auth/oauth/:provider/callback
  app.get(
    OAUTH_CALLBACK_PATH,
    { config: oauthRouteConfig("GET", OAUTH_CALLBACK_PATH) },
    async (request: FastifyRequest<{ Params: { provider: string }; Querystring: Record<string, unknown> }>, reply) => {
      noStore(reply);
      let intent: "signin" | "link" = "signin";
      try {
        const text = (value: unknown) => (typeof value === "string" ? value : undefined);
        const state = text(request.query.state);
        const code = text(request.query.code);
        const providerError = text(request.query.error);
        const providerId = request.params.provider;
        if (!state || !isProviderId(providerId)) {
          if (state) await discardOAuthState(redis, state);
          return fail(reply, "state_invalid");
        }
        // Burns the state first: whatever happens next, this attempt cannot be replayed.
        const data = await consumeOAuthState(redis, state, parseCookies(request.headers.cookie)[OAUTH_STATE_COOKIE] ?? "", providerId);
        if (!data) return fail(reply, "state_invalid");
        intent = data.intent;

        if (providerError !== undefined) return fail(reply, providerError === "access_denied" ? "cancelled" : "provider_error", intent);
        const provider = providers.get(providerId);
        if (!code || !provider) return fail(reply, "provider_error", intent);

        let fetched: NormalizedProfile;
        try {
          fetched = await provider.fetchProfile({ code, codeVerifier: data.codeVerifier, redirectUri: oauthRedirectUri(config, providerId) });
        } catch (error) {
          // Provider errors carry fixed messages only; anything else is logged by class name alone.
          request.log.warn({ provider: providerId, reason: error instanceof Error && error.name === "OAuthProviderError" ? error.message : "unexpected" }, "OAuth provider exchange failed");
          return fail(reply, "provider_error", intent);
        }
        const email = cleanEmail(fetched.email);
        const profile: NormalizedProfile = { ...fetched, email, emailVerified: email !== null && fetched.emailVerified };

        if (data.intent === "link") return await finishLink(request, reply, data.linkSessionHash ?? "", profile);
        return await finishSignIn(request, reply, profile, safeReturnTo(data.returnTo));
      } catch (error) {
        request.log.error({ err: error instanceof Error ? { name: error.name, code: (error as { code?: unknown }).code } : "unknown" }, "OAuth callback failed");
        return fail(reply, "provider_error", intent);
      }
    },
  );

  /** Best effort: ends a session that was created but cannot be delivered; a failure here must not hide the original error. */
  async function revokeUndelivered(tokenHash: Buffer): Promise<void> {
    try {
      await pool.query("SELECT spark.auth_revoke_session($1)", [tokenHash]);
    } catch {
      // The session expires on its own; nothing else to do.
    }
  }

  async function finishSignIn(request: FastifyRequest, reply: FastifyReply, profile: NormalizedProfile, returnTo: string) {
    const session = newSessionToken();
    const userAgent = request.headers["user-agent"];
    const row = (await pool.query<SignInRow>(
      `SELECT outcome, ${PRINCIPAL_COLUMNS} FROM spark.auth_oauth_sign_in($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [profile.provider, profile.issuer, profile.subject, profile.email, profile.emailVerified, profile.displayName, profile.avatarUrl, session.tokenHash, session.expiresAt, typeof userAgent === "string" ? userAgent : null],
    )).rows[0];

    switch (row?.outcome) {
      case "signed_in":
      case "linked_and_signed_in": {
        try {
          if (!row.user_id || !toPrincipal(row as PrincipalRow)) throw new Error("OAuth sign-in returned no principal");
          // Rotate: a session presented with this request (another account on a shared browser) ends here.
          const previous = readSessionTokenHash(request.headers.cookie);
          if (previous) await pool.query("SELECT spark.auth_revoke_session($1)", [previous]);
        } catch (error) {
          // The new session was created but will never be handed to the browser.
          await revokeUndelivered(session.tokenHash);
          throw error;
        }
        clearOAuthCookie(reply, OAUTH_STATE_COOKIE);
        clearOAuthCookie(reply, OAUTH_SIGNUP_COOKIE);
        setSessionCookie(reply, session.token, SESSION_TTL_SECONDS);
        return redirect(reply, appUrl(returnTo));
      }
      case "needs_signup": {
        // An account is only created from an address the provider verified; an unverified or missing one could be anyone's.
        if (profile.email === null || !profile.emailVerified) return fail(reply, "email_unverified");
        const token = await createPendingSignup(redis, profile, returnTo);
        clearOAuthCookie(reply, OAUTH_STATE_COOKIE);
        setOAuthCookie(reply, OAUTH_SIGNUP_COOKIE, token);
        return redirect(reply, appUrl("/signup/oauth"));
      }
      case "link_from_settings":
        return fail(reply, "link_from_settings");
      case "account_suspended":
        return fail(reply, "account_suspended");
      default:
        await revokeUndelivered(session.tokenHash);
        throw new Error(`Unexpected OAuth sign-in outcome: ${row?.outcome ?? "none"}`);
    }
  }

  async function finishLink(request: FastifyRequest, reply: FastifyReply, expectedSessionHash: string, profile: NormalizedProfile) {
    const hash = readSessionTokenHash(request.headers.cookie);
    // The link must be completed by the session that started it, never by whoever holds the callback URL.
    if (!hash || hash.toString("hex") !== expectedSessionHash) return fail(reply, "state_invalid", "link");
    const result = (await pool.query<{ result: string }>(
      "SELECT spark.auth_oauth_link($1,$2,$3,$4,$5,$6) AS result",
      [hash, profile.provider, profile.issuer, profile.subject, profile.email, profile.emailVerified],
    )).rows[0]?.result;
    switch (result) {
      case "linked":
      case "already_linked":
        clearOAuthCookie(reply, OAUTH_STATE_COOKIE);
        return redirect(reply, appUrl(`/settings/account?connected=${profile.provider}`));
      case "identity_in_use":
      case "provider_already_linked":
      case "email_unverified":
        return fail(reply, result, "link");
      case "no_session":
        return fail(reply, "state_invalid", "link");
      default:
        throw new Error(`Unexpected OAuth link outcome: ${result ?? "none"}`);
    }
  }

  // GET /api/v1/auth/oauth/signup
  app.get(OAUTH_SIGNUP_PATH, { config: oauthRouteConfig("GET", OAUTH_SIGNUP_PATH) }, async (request, reply) => {
    noStore(reply);
    const token = parseCookies(request.headers.cookie)[OAUTH_SIGNUP_COOKIE];
    const pending = token ? await readPendingSignup(redis, token) : null;
    // Defensive: the callback never stores a profile without a verified email.
    if (!pending || pending.email === null || !pending.emailVerified) return signupExpired(request, reply);
    return { provider: pending.provider, email: pending.email, emailVerified: true, displayName: pending.displayName, avatarUrl: pending.avatarUrl, returnTo: pending.returnTo };
  });

  // POST /api/v1/auth/oauth/signup
  app.post(
    OAUTH_SIGNUP_PATH,
    {
      config: oauthRouteConfig("POST", OAUTH_SIGNUP_PATH),
      schema: {
        body: {
          type: "object",
          required: ["displayName"],
          // Fastify strips unknown keys instead of failing; propertyNames makes them a 400.
          propertyNames: { enum: ["displayName"] },
          properties: {
            // Length is checked after trimming (below); the schema only bounds the raw size.
            displayName: { type: "string", minLength: 1, maxLength: 1000 },
          },
          additionalProperties: false,
        },
      },
    },
    async (request: FastifyRequest<{ Body: { displayName: string } }>, reply) => {
      noStore(reply);
      const token = parseCookies(request.headers.cookie)[OAUTH_SIGNUP_COOKIE];
      const pending = token ? await readPendingSignup(redis, token) : null;
      if (!token || !pending || pending.email === null || !pending.emailVerified) return signupExpired(request, reply);

      const displayName = request.body.displayName.trim();
      if (!displayName || displayName.length > 100) {
        return problem(request, reply, 400, "Bad Request", "invalid_display_name", "Display name must be between 1 and 100 characters.");
      }

      const session = newSessionToken();
      const userAgent = request.headers["user-agent"];
      let row: SignInRow | undefined;
      try {
        row = (await pool.query<SignInRow>(
          `SELECT outcome, ${PRINCIPAL_COLUMNS} FROM spark.auth_oauth_create_account($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [pending.provider, pending.issuer, pending.subject, pending.email, pending.emailVerified, displayName, pending.avatarUrl, session.tokenHash, session.expiresAt, typeof userAgent === "string" ? userAgent : null],
        )).rows[0];
      } catch (error) {
        if (isInvalidParameter(error)) return problem(request, reply, 400, "Bad Request", "invalid_input", invalidInputDetail(error, new Set()));
        throw error;
      }

      switch (row?.outcome) {
        case "created": {
          let principal;
          try {
            principal = row.user_id ? toPrincipal(row as PrincipalRow) : null;
            if (!principal) throw new Error("OAuth account creation returned no principal");
            const previous = readSessionTokenHash(request.headers.cookie);
            if (previous) await pool.query("SELECT spark.auth_revoke_session($1)", [previous]);
          } catch (error) {
            await revokeUndelivered(session.tokenHash);
            throw error;
          }
          // The account exists: a Redis failure here must not turn the answer into an error. The pending record expires anyway.
          try {
            await consumePendingSignup(redis, token);
          } catch {
            request.log.warn("Could not clear the pending OAuth signup");
          }
          clearOAuthCookie(reply, OAUTH_SIGNUP_COOKIE);
          setSessionCookie(reply, session.token, SESSION_TTL_SECONDS);
          return reply.code(201).send(principalBody(principal));
        }
        case "email_in_use":
          await consumePendingSignup(redis, token);
          clearOAuthCookie(reply, OAUTH_SIGNUP_COOKIE);
          return problem(request, reply, 409, "Conflict", "link_from_settings", "An account with this email already exists. Sign in to it, then connect this provider in Account settings.");
        case "email_unverified":
          await consumePendingSignup(redis, token);
          clearOAuthCookie(reply, OAUTH_SIGNUP_COOKIE);
          return problem(request, reply, 409, "Conflict", "email_unverified", "Your email with that provider is not verified. Verify it there, then try again.");
        case "identity_in_use":
          await consumePendingSignup(redis, token);
          clearOAuthCookie(reply, OAUTH_SIGNUP_COOKIE);
          return problem(request, reply, 409, "Conflict", "identity_in_use", "This provider account is already connected to a Spark account.");
        default:
          throw new Error(`Unexpected OAuth account creation outcome: ${row?.outcome ?? "none"}`);
      }
    },
  );
}
