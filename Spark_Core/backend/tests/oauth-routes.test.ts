import { createHash } from "node:crypto";
import { Writable } from "node:stream";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildAuthApp } from "../src/app.js";
import { loadAuthConfig } from "../src/config.js";
import { codeChallengeS256 } from "../src/modules/oauth/pkce.js";
import {
  OAuthProviderError,
  oauthRedirectUri,
  type NormalizedProfile,
  type OAuthProvider,
  type OAuthProviderId,
} from "../src/modules/oauth/providers.js";
import { createGoogleProvider } from "../src/modules/oauth/google.js";
import { createPendingSignup } from "../src/modules/oauth/state.js";
import { OAUTH_ROUTES, redactOAuthUrl } from "../src/routes/oauth-routes-table.js";
import { fakePool, dbError, principalRow, type QueryHandler } from "./fake-pool.js";
import { fakeRedis } from "./fake-redis.js";

const APP = "http://localhost:3000";
const config = loadAuthConfig({ NODE_ENV: "test" });
const mockConfig = loadAuthConfig({ NODE_ENV: "test", OAUTH_MOCK: "1" });
const SESSION = "11".repeat(32);
const SESSION_HASH = createHash("sha256").update(SESSION).digest();

const profile: NormalizedProfile = {
  provider: "google",
  issuer: "https://accounts.google.com",
  subject: "sub-1",
  email: " Ada@Example.com ",
  emailVerified: true,
  displayName: "Ada",
  avatarUrl: "https://img.example/a.png",
};

type Stub = OAuthProvider & { fetchProfile: ReturnType<typeof vi.fn> };
function stub(id: OAuthProviderId, result: NormalizedProfile | Error = { ...profile, provider: id }): Stub {
  return {
    id,
    name: id === "google" ? "Google" : "GitHub",
    authorizeUrl: ({ state, codeChallenge, redirectUri }) =>
      `https://idp.test/${id}/authorize?${new URLSearchParams({ state, code_challenge: codeChallenge, redirect_uri: redirectUri })}`,
    fetchProfile: vi.fn(async () => {
      if (result instanceof Error) throw result;
      return result;
    }),
  };
}

const open: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((app) => app.close()));
});

const signInRow = (outcome: string, principal = true) => [{
  outcome,
  ...(principal
    ? principalRow
    : { user_id: null, display_name: null, avatar_url: null, email: null, platform_roles: null, workspaces: null, email_verified: null }),
}];
const sessionRows: [string, QueryHandler] = ["auth_session_principal", () => [principalRow]];

interface Harness {
  app: FastifyInstance;
  redis: ReturnType<typeof fakeRedis>;
  calls: ReturnType<typeof fakePool>["calls"];
  providers: Map<OAuthProviderId, OAuthProvider>;
}
async function harness(options: {
  handlers?: Array<[string, QueryHandler]>;
  providers?: OAuthProvider[];
  logStream?: Writable;
} = {}): Promise<Harness> {
  const redis = fakeRedis();
  const { pool, calls } = fakePool(options.handlers ?? []);
  const providers = new Map((options.providers ?? [stub("google"), stub("github")]).map((provider) => [provider.id, provider] as const));
  const app = await buildAuthApp({
    config,
    pool,
    redis: redis.redis,
    rateLimit: false,
    logger: options.logStream !== undefined,
    ...(options.logStream ? { logStream: options.logStream } : {}),
    oauthProviders: providers,
  });
  open.push(app);
  return { app, redis, calls, providers };
}

const setCookies = (response: LightMyRequestResponse): string[] => {
  const raw = response.headers["set-cookie"];
  return raw === undefined ? [] : Array.isArray(raw) ? raw : [String(raw)];
};
const cookieNamed = (response: LightMyRequestResponse, name: string) => setCookies(response).find((cookie) => cookie.startsWith(`${name}=`));
const cookieValue = (response: LightMyRequestResponse, name: string) => cookieNamed(response, name)?.split(";")[0]?.slice(name.length + 1) ?? "";
const isCleared = (response: LightMyRequestResponse, name: string) => /Max-Age=0\b/u.test(cookieNamed(response, name) ?? "");

async function begin(h: Harness, provider: string, query = "", headers: Record<string, string> = {}) {
  const response = await h.app.inject({ method: "GET", url: `/api/v1/auth/oauth/${provider}/start${query}`, headers });
  const location = response.headers.location;
  const url = typeof location === "string" ? new URL(location) : null;
  return { response, state: url?.searchParams.get("state") ?? "", challenge: url?.searchParams.get("code_challenge") ?? "", cookie: cookieValue(response, "spark_oauth") };
}

async function callback(h: Harness, provider: string, options: { state: string; cookie?: string | null; query?: string; headers?: Record<string, string> }) {
  const cookies = [options.cookie ? `spark_oauth=${options.cookie}` : null, options.headers?.cookie ?? null].filter(Boolean).join("; ");
  return h.app.inject({
    method: "GET",
    url: `/api/v1/auth/oauth/${provider}/callback?${options.query ?? "code=the-code"}&state=${options.state}`,
    headers: { ...options.headers, ...(cookies ? { cookie: cookies } : {}) },
  });
}

function expectRedirect(response: LightMyRequestResponse, path: string) {
  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe(`${APP}${path}`);
  expect(response.headers["cache-control"]).toBe("private, no-store");
}

async function flow(h: Harness, provider = "google", options: { query?: string; cb?: string; headers?: Record<string, string> } = {}) {
  const started = await begin(h, provider, options.query ?? "", options.headers);
  return { started, response: await callback(h, provider, { state: started.state, cookie: started.cookie, query: options.cb, headers: options.headers }) };
}

describe("GET /api/v1/auth/oauth/providers", () => {
  it("lists every provider with whether it is configured", async () => {
    const h = await harness({ providers: [stub("google")] });
    const response = await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/providers" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.json()).toEqual({
      items: [
        { id: "google", name: "Google", enabled: true },
        { id: "github", name: "GitHub", enabled: false },
      ],
    });
  });

  it("lists the mock provider only when it is enabled", async () => {
    const h = await harness({ providers: [stub("google"), stub("mock")] });
    const response = await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/providers" });
    expect(response.json().items.map((item: { id: string }) => item.id)).toEqual(["google", "github", "mock"]);
  });
});

describe("start", () => {
  it("redirects to the provider with PKCE and binds the state to a cookie", async () => {
    const h = await harness();
    const { response, state, challenge, cookie } = await begin(h, "google", "?returnTo=/projects%3Fa%3D1");
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toMatch(/^https:\/\/idp\.test\/google\/authorize\?/u);
    expect(new URL(String(response.headers.location)).searchParams.get("redirect_uri")).toBe(oauthRedirectUri(config, "google"));
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(state).toMatch(/^[0-9a-f]{64}$/u);
    expect(cookie).toBe(createHash("sha256").update(state).digest("hex"));
    const flags = cookieNamed(response, "spark_oauth") ?? "";
    expect(flags).toContain("HttpOnly");
    expect(flags).toContain("SameSite=Lax");
    expect(flags).toContain("Path=/api/v1/auth/oauth");
    expect(flags).toContain("Max-Age=600");
    expect(flags).not.toContain("Secure");
    const stored = JSON.parse(h.redis.data.get(`oauth:state:${cookie}`)?.value ?? "null") as { codeVerifier: string; intent: string; returnTo: string; provider: string };
    expect(codeChallengeS256(stored.codeVerifier)).toBe(challenge);
    expect(stored).toMatchObject({ provider: "google", intent: "signin", returnTo: "/projects?a=1" });
  });

  it("marks the cookie Secure in production", async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const h = await harness();
      const { response } = await begin(h, "google");
      expect(cookieNamed(response, "spark_oauth")).toContain("Secure");
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  });

  it("redirects a disabled or unknown provider to the login page instead of answering JSON", async () => {
    const h = await harness({ providers: [stub("google")] });
    for (const id of ["github", "mock", "twitter"]) {
      expectRedirect(await h.app.inject({ method: "GET", url: `/api/v1/auth/oauth/${id}/start` }), "/login?oauth_error=provider_error");
      expectRedirect(await h.app.inject({ method: "GET", url: `/api/v1/auth/oauth/${id}/start?intent=link` }), "/settings/account?oauth_error=provider_error");
    }
    expect(h.redis.data.size).toBe(0);
  });

  it("rejects off-site returnTo values before storing them", async () => {
    const h = await harness();
    for (const bad of ["https://evil.example/", "//evil.example", "/\\evil.example", "/.//evil.example"]) {
      const { cookie } = await begin(h, "google", `?returnTo=${encodeURIComponent(bad)}`);
      expect(JSON.parse(h.redis.data.get(`oauth:state:${cookie}`)?.value ?? "{}")).toMatchObject({ returnTo: "/workspace" });
    }
  });

  it("redirects an unknown intent to the login page", async () => {
    const h = await harness();
    expectRedirect(await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/google/start?intent=admin" }), "/login?oauth_error=provider_error");
    expect(h.redis.data.size).toBe(0);
  });

  it("requires a live session for intent=link and binds the state to it", async () => {
    const h = await harness({ handlers: [["auth_session_principal", (_sql, params) => (Buffer.from(params[0] as Buffer).equals(SESSION_HASH) ? [principalRow] : [])]] });
    const none = await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/google/start?intent=link" });
    expectRedirect(none, "/login?oauth_error=state_invalid");
    const dead = await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/google/start?intent=link", headers: { cookie: `spark_session=${"22".repeat(32)}` } });
    expectRedirect(dead, "/login?oauth_error=state_invalid");
    expect(isCleared(dead, "spark_session")).toBe(true);
    expect(h.redis.data.size).toBe(0);

    const { response, cookie } = await begin(h, "google", "?intent=link", { cookie: `spark_session=${SESSION}` });
    expect(response.statusCode).toBe(302);
    expect(JSON.parse(h.redis.data.get(`oauth:state:${cookie}`)?.value ?? "{}")).toMatchObject({ intent: "link", linkSessionHash: SESSION_HASH.toString("hex") });
  });
});

describe("callback: sign-in outcomes", () => {
  // outcome, has principal, redirect path, session cookie, signup cookie
  const cases: Array<[string, boolean, string, boolean, boolean]> = [
    ["signed_in", true, "/projects?a=1", true, false],
    ["linked_and_signed_in", true, "/projects?a=1", true, false],
    ["needs_signup", false, "/signup/oauth", false, true],
    ["link_from_settings", false, "/login?oauth_error=link_from_settings", false, false],
    ["account_suspended", false, "/login?oauth_error=account_suspended", false, false],
  ];
  for (const [outcome, hasPrincipal, path, session, signup] of cases) {
    it(`maps ${outcome} to ${path}`, async () => {
      const h = await harness({ handlers: [["auth_oauth_sign_in", () => signInRow(outcome, hasPrincipal)]] });
      const { response, started } = await flow(h, "google", { query: "?returnTo=/projects%3Fa%3D1" });
      expectRedirect(response, path);
      expect(Boolean(cookieNamed(response, "spark_session") && !isCleared(response, "spark_session"))).toBe(session);
      expect(Boolean(cookieNamed(response, "spark_oauth_signup") && !isCleared(response, "spark_oauth_signup"))).toBe(signup);
      expect(isCleared(response, "spark_oauth")).toBe(true);
      expect(h.redis.data.has(`oauth:state:${started.cookie}`)).toBe(false);
      if (signup) {
        const flags = cookieNamed(response, "spark_oauth_signup") ?? "";
        expect(flags).toContain("Path=/api/v1/auth/oauth");
        expect(flags).toContain("Max-Age=600");
        expect(flags).toContain("HttpOnly");
        expect(flags).toContain("SameSite=Lax");
        const stored = [...h.redis.data.entries()].find(([key]) => key.startsWith("oauth:signup:"));
        expect(JSON.parse(stored?.[1].value ?? "{}")).toMatchObject({ subject: "sub-1", email: "Ada@Example.com", returnTo: "/projects?a=1" });
        expect(createHash("sha256").update(cookieValue(response, "spark_oauth_signup")).digest("hex")).toBe(stored?.[0].slice("oauth:signup:".length));
      }
    });
  }

  it("passes the normalized profile and a fresh session to the database", async () => {
    const h = await harness({ handlers: [["auth_oauth_sign_in", () => signInRow("signed_in")]] });
    const { response } = await flow(h, "google", { headers: { "user-agent": "Mozilla/5.0 Firefox/130.0" } });
    expect(response.statusCode).toBe(302);
    const call = h.calls.find((entry) => entry.sql.includes("auth_oauth_sign_in"));
    const [provider, issuer, subject, email, verified, name, avatar, tokenHash, expiresAt, agent] = call?.params ?? [];
    expect([provider, issuer, subject, email, verified, name, avatar]).toEqual(["google", "https://accounts.google.com", "sub-1", "Ada@Example.com", true, "Ada", "https://img.example/a.png"]);
    expect(agent).toBe("Mozilla/5.0 Firefox/130.0");
    expect(expiresAt).toBeInstanceOf(Date);
    const token = cookieValue(response, "spark_session");
    expect(token).toMatch(/^[0-9a-f]{64}$/u);
    expect(Buffer.from(tokenHash as Buffer).equals(createHash("sha256").update(token).digest())).toBe(true);
    expect(cookieNamed(response, "spark_session")).toContain("Max-Age=604800");
  });

  it("treats a malformed provider email as no email", async () => {
    const h = await harness({ providers: [stub("google", { ...profile, email: "not-an-email", emailVerified: true })], handlers: [["auth_oauth_sign_in", () => signInRow("needs_signup", false)]] });
    await flow(h);
    const call = h.calls.find((entry) => entry.sql.includes("auth_oauth_sign_in"));
    expect(call?.params[3]).toBeNull();
    expect(call?.params[4]).toBe(false);
  });

  // R17: an account is never created from an unverified or missing provider email, so nobody can claim an address they do not own.
  it("sends needs_signup with an unverified Google email to email_unverified, with no pending signup", async () => {
    const h = await harness({ providers: [stub("google", { ...profile, emailVerified: false })], handlers: [["auth_oauth_sign_in", () => signInRow("needs_signup", false)]] });
    const { response } = await flow(h);
    expectRedirect(response, "/login?oauth_error=email_unverified");
    expect(isCleared(response, "spark_oauth")).toBe(true);
    expect(isCleared(response, "spark_oauth_signup")).toBe(true);
    expect(cookieNamed(response, "spark_session")).toBeUndefined();
    expect([...h.redis.data.keys()].filter((key) => key.startsWith("oauth:signup"))).toEqual([]);
  });

  it("sends needs_signup for a GitHub profile without an email to email_unverified, with no pending signup", async () => {
    const h = await harness({ providers: [stub("github", { ...profile, provider: "github", email: null, emailVerified: false })], handlers: [["auth_oauth_sign_in", () => signInRow("needs_signup", false)]] });
    const { response } = await flow(h, "github");
    expectRedirect(response, "/login?oauth_error=email_unverified");
    expect(isCleared(response, "spark_oauth_signup")).toBe(true);
    expect([...h.redis.data.keys()].filter((key) => key.startsWith("oauth:signup"))).toEqual([]);
  });

  it("revokes the session cookie that was presented", async () => {
    const h = await harness({ handlers: [["auth_oauth_sign_in", () => signInRow("signed_in")]] });
    await flow(h, "google", { headers: { cookie: `spark_session=${SESSION}` } });
    const revoke = h.calls.find((entry) => entry.sql.includes("auth_revoke_session"));
    expect(Buffer.from(revoke?.params[0] as Buffer).equals(SESSION_HASH)).toBe(true);
  });

  it("re-validates returnTo when the state is used", async () => {
    const h = await harness({ handlers: [["auth_oauth_sign_in", () => signInRow("signed_in")]] });
    const started = await begin(h, "google");
    const key = `oauth:state:${started.cookie}`;
    const stored = JSON.parse(h.redis.data.get(key)?.value ?? "{}") as Record<string, unknown>;
    h.redis.data.set(key, { value: JSON.stringify({ ...stored, returnTo: "//evil.example/x" }), ttl: 600 });
    const response = await callback(h, "google", { state: started.state, cookie: started.cookie });
    expectRedirect(response, "/workspace");
  });

  it("builds every redirect from config, never from the Host header", async () => {
    const h = await harness({ handlers: [["auth_oauth_sign_in", () => signInRow("signed_in")]] });
    const { response } = await flow(h, "google", { headers: { host: "evil.example", "x-forwarded-host": "evil.example" } });
    expect(String(response.headers.location).startsWith(`${APP}/`)).toBe(true);
  });
});

describe("callback: failures", () => {
  const failed = (h: Harness, response: LightMyRequestResponse, code: string, path = "/login") => {
    expectRedirect(response, `${path}?oauth_error=${code}`);
    expect(isCleared(response, "spark_oauth")).toBe(true);
    expect(cookieNamed(response, "spark_session")).toBeUndefined();
    expect([...h.redis.data.keys()].filter((key) => key.startsWith("oauth:state:"))).toEqual([]);
    expect(h.calls.some((call) => call.sql.includes("auth_oauth_"))).toBe(false);
  };

  it("burns the state and reports state_invalid when the cookie is missing", async () => {
    const h = await harness();
    const started = await begin(h, "google");
    failed(h, await callback(h, "google", { state: started.state, cookie: null }), "state_invalid");
  });

  it("reports state_invalid for a cookie that does not match, and the state cannot be replayed", async () => {
    const h = await harness({ handlers: [["auth_oauth_sign_in", () => signInRow("signed_in")]] });
    const started = await begin(h, "google");
    failed(h, await callback(h, "google", { state: started.state, cookie: createHash("sha256").update("other").digest("hex") }), "state_invalid");
    failed(h, await callback(h, "google", { state: started.state, cookie: started.cookie }), "state_invalid");
  });

  it("reports state_invalid for malformed or unknown state", async () => {
    const h = await harness();
    failed(h, await callback(h, "google", { state: "nope", cookie: "a".repeat(64) }), "state_invalid");
    failed(h, await callback(h, "google", { state: "a".repeat(64), cookie: "a".repeat(64) }), "state_invalid");
    failed(h, await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/google/callback?code=x" }), "state_invalid");
  });

  it("reports state_invalid when the callback provider differs from the stored one, and burns the state", async () => {
    const h = await harness();
    const started = await begin(h, "google");
    failed(h, await callback(h, "github", { state: started.state, cookie: started.cookie }), "state_invalid");
    expect(h.providers.get("github")?.fetchProfile).not.toHaveBeenCalled();
  });

  it("burns the state for an unknown provider path", async () => {
    const h = await harness();
    const started = await begin(h, "google");
    failed(h, await callback(h, "twitter", { state: started.state, cookie: started.cookie }), "state_invalid");
  });

  it("maps error=access_denied to cancelled and burns the state", async () => {
    const h = await harness();
    const started = await begin(h, "google");
    failed(h, await callback(h, "google", { state: started.state, cookie: started.cookie, query: "error=access_denied&error_description=secret-detail" }), "cancelled");
    expect(h.providers.get("google")?.fetchProfile).not.toHaveBeenCalled();
  });

  it("maps any other provider error to provider_error", async () => {
    const h = await harness();
    const started = await begin(h, "google");
    failed(h, await callback(h, "google", { state: started.state, cookie: started.cookie, query: "error=server_error" }), "provider_error");
  });

  it("answers provider_error when the code is missing", async () => {
    const h = await harness();
    const started = await begin(h, "google");
    const response = await h.app.inject({ method: "GET", url: `/api/v1/auth/oauth/google/callback?state=${started.state}`, headers: { cookie: `spark_oauth=${started.cookie}` } });
    failed(h, response, "provider_error");
  });

  it("maps a provider failure to provider_error without leaking the message", async () => {
    const h = await harness({ providers: [stub("google", new OAuthProviderError("Google token request failed")), stub("github")] });
    const { response } = await flow(h);
    failed(h, response, "provider_error");
    expect(JSON.stringify(response.headers)).not.toContain("token request");
  });

  it("maps a provider timeout to provider_error", async () => {
    const hang = ((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    })) as unknown as typeof fetch;
    const google = createGoogleProvider({ clientId: "gid", clientSecret: "secret" }, { fetchImpl: hang, timeoutMs: 20 });
    const h = await harness({ providers: [google] });
    const { response } = await flow(h);
    failed(h, response, "provider_error");
  });

  it("maps a database failure to provider_error and creates no session", async () => {
    const h = await harness({ handlers: [["auth_oauth_sign_in", () => dbError("08006")]] });
    const { response } = await flow(h);
    expectRedirect(response, "/login?oauth_error=provider_error");
    expect(isCleared(response, "spark_oauth")).toBe(true);
    expect(cookieNamed(response, "spark_session")).toBeUndefined();
  });

  it("maps an unexpected outcome to provider_error", async () => {
    const h = await harness({ handlers: [["auth_oauth_sign_in", () => signInRow("surprise", false)]] });
    const { response } = await flow(h);
    expectRedirect(response, "/login?oauth_error=provider_error");
  });
});

describe("callback: link intent", () => {
  const sessionHeader = { cookie: `spark_session=${SESSION}` };
  const linkHandlers = (outcome: string): Array<[string, QueryHandler]> => [sessionRows, ["auth_oauth_link", () => [{ result: outcome }]]];

  async function link(outcome: string, options: { cb?: string; callbackHeaders?: Record<string, string>; providers?: OAuthProvider[] } = {}) {
    const h = await harness({ handlers: linkHandlers(outcome), ...(options.providers ? { providers: options.providers } : {}) });
    const started = await begin(h, "google", "?intent=link&returnTo=/ignored", sessionHeader);
    const response = await callback(h, "google", { state: started.state, cookie: started.cookie, query: options.cb, headers: options.callbackHeaders ?? sessionHeader });
    return { h, response };
  }

  for (const outcome of ["linked", "already_linked"]) {
    it(`maps ${outcome} to the settings page without touching the session`, async () => {
      const { h, response } = await link(outcome);
      expectRedirect(response, "/settings/account?connected=google");
      expect(cookieNamed(response, "spark_session")).toBeUndefined();
      expect(isCleared(response, "spark_oauth")).toBe(true);
      const call = h.calls.find((entry) => entry.sql.includes("auth_oauth_link"));
      expect(Buffer.from(call?.params[0] as Buffer).equals(SESSION_HASH)).toBe(true);
      expect(call?.params.slice(1)).toEqual(["google", "https://accounts.google.com", "sub-1", "Ada@Example.com", true]);
      expect(h.calls.some((entry) => entry.sql.includes("auth_oauth_sign_in"))).toBe(false);
    });
  }

  for (const code of ["identity_in_use", "provider_already_linked", "email_unverified"]) {
    it(`maps ${code} to the settings page`, async () => {
      const { response } = await link(code);
      expectRedirect(response, `/settings/account?oauth_error=${code}`);
    });
  }

  it("maps no_session to the settings page as state_invalid", async () => {
    const { response } = await link("no_session");
    expectRedirect(response, "/settings/account?oauth_error=state_invalid");
  });

  it("refuses when the session that started the flow is gone or different", async () => {
    for (const headers of [{}, { cookie: `spark_session=${"33".repeat(32)}` }]) {
      const { h, response } = await link("linked", { callbackHeaders: headers });
      expectRedirect(response, "/settings/account?oauth_error=state_invalid");
      expect(isCleared(response, "spark_oauth")).toBe(true);
      expect(h.calls.some((entry) => entry.sql.includes("auth_oauth_link"))).toBe(false);
    }
  });

  it("reports cancelled and provider errors on the settings page", async () => {
    expectRedirect((await link("linked", { cb: "error=access_denied" })).response, "/settings/account?oauth_error=cancelled");
    const failing = await link("linked", { providers: [stub("google", new OAuthProviderError("Google token request failed"))] });
    expectRedirect(failing.response, "/settings/account?oauth_error=provider_error");
  });
});

describe("POST/GET /api/v1/auth/oauth/signup", () => {
  const created = [{ outcome: "created", ...principalRow, email: "ada@example.com", platform_roles: [], email_verified: false }];

  // The callback stores the cleaned profile (trimmed email).
  const stored: NormalizedProfile = { ...profile, email: "Ada@Example.com" };
  const pending = (h: Harness, who: NormalizedProfile = stored, returnTo?: string) => createPendingSignup(h.redis.redis, who, returnTo);
  const post = (h: Harness, token: string | null, payload: unknown, headers: Record<string, string> = {}) =>
    h.app.inject({ method: "POST", url: "/api/v1/auth/oauth/signup", payload: payload as object, headers: { ...headers, ...(token ? { cookie: `spark_oauth_signup=${token}` } : {}) } });

  it("returns the pending profile", async () => {
    const h = await harness();
    const token = await pending(h);
    const response = await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/signup", headers: { cookie: `spark_oauth_signup=${token}` } });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.json()).toEqual({ provider: "google", email: "Ada@Example.com", emailVerified: true, displayName: "Ada", avatarUrl: "https://img.example/a.png", returnTo: "/workspace" });
  });

  it("returns the stored returnTo", async () => {
    const h = await harness();
    const token = await pending(h, stored, "/invitations/accept?token=abc");
    const response = await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/signup", headers: { cookie: `spark_oauth_signup=${token}` } });
    expect(response.json()).toMatchObject({ returnTo: "/invitations/accept?token=abc" });
  });

  it("answers 410 signup_expired for a pending profile without a verified email (defensive)", async () => {
    const h = await harness({ handlers: [["auth_oauth_create_account", () => created]] });
    for (const bad of [{ ...stored, emailVerified: false }, { ...stored, provider: "github" as const, email: null, emailVerified: false }]) {
      const token = await pending(h, bad);
      const get = await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/signup", headers: { cookie: `spark_oauth_signup=${token}` } });
      expect(get.statusCode).toBe(410);
      expect(get.json()).toMatchObject({ code: "signup_expired" });
      expect((await post(h, token, { displayName: "Ada" })).statusCode).toBe(410);
    }
    expect(h.calls.some((entry) => entry.sql.includes("auth_oauth_create_account"))).toBe(false);
  });

  it("answers 410 signup_expired for a missing, unknown or malformed cookie", async () => {
    const h = await harness();
    for (const token of [null, "a".repeat(64), "short"]) {
      const get = await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/signup", headers: token ? { cookie: `spark_oauth_signup=${token}` } : {} });
      expect(get.statusCode).toBe(410);
      expect(get.json()).toMatchObject({ code: "signup_expired" });
      expect(isCleared(get, "spark_oauth_signup")).toBe(true);
      const response = await post(h, token, { displayName: "Ada" });
      expect(response.statusCode).toBe(410);
      expect(response.json()).toMatchObject({ code: "signup_expired" });
    }
  });

  it("creates the account, starts the session and burns the pending signup", async () => {
    const h = await harness({ handlers: [["auth_oauth_create_account", () => created]] });
    const token = await pending(h);
    const response = await post(h, token, { displayName: "  Ada Lovelace  " }, { "user-agent": "Mozilla/5.0 Firefox/130.0" });
    expect(response.statusCode).toBe(201);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.json()).toMatchObject({ user: { id: principalRow.user_id, email: "ada@example.com", platformRoles: [], emailVerified: false }, workspaces: [] });
    expect(cookieValue(response, "spark_session")).toMatch(/^[0-9a-f]{64}$/u);
    expect(isCleared(response, "spark_oauth_signup")).toBe(true);
    const call = h.calls.find((entry) => entry.sql.includes("auth_oauth_create_account"));
    expect(call?.params.slice(0, 7)).toEqual(["google", "https://accounts.google.com", "sub-1", "Ada@Example.com", true, "Ada Lovelace", "https://img.example/a.png"]);
    expect(call?.params[9]).toBe("Mozilla/5.0 Firefox/130.0");
    expect(Buffer.from(call?.params[7] as Buffer).equals(createHash("sha256").update(cookieValue(response, "spark_session")).digest())).toBe(true);
    expect((await post(h, token, { displayName: "Ada" })).statusCode).toBe(410);
  });

  it("no longer accepts a typed email: unknown body keys are rejected", async () => {
    const h = await harness({ handlers: [["auth_oauth_create_account", () => created]] });
    const token = await pending(h);
    const response = await post(h, token, { displayName: "Ada", email: "other@example.com" });
    expect(response.statusCode).toBe(400);
    expect(h.calls.some((entry) => entry.sql.includes("auth_oauth_create_account"))).toBe(false);
  });

  it("answers 409 email_unverified when the database refuses an unverified email, and burns the pending signup", async () => {
    const h = await harness({ handlers: [["auth_oauth_create_account", () => [{ outcome: "email_unverified", user_id: null }]]] });
    const token = await pending(h);
    const response = await post(h, token, { displayName: "Ada" });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: "email_unverified" });
    expect(isCleared(response, "spark_oauth_signup")).toBe(true);
    expect((await post(h, token, { displayName: "Ada" })).statusCode).toBe(410);
  });

  it("validates the body", async () => {
    const h = await harness({ handlers: [["auth_oauth_create_account", () => created]] });
    const token = await pending(h);
    for (const payload of [{}, { displayName: "" }, { displayName: "   " }, { displayName: "x".repeat(101) }, { displayName: "Ada", admin: true }]) {
      expect((await post(h, token, payload)).statusCode).toBe(400);
    }
    expect(h.calls.some((entry) => entry.sql.includes("auth_oauth_create_account"))).toBe(false);
    // Still pending after the failed attempts.
    expect((await post(h, token, { displayName: "x".repeat(100) })).statusCode).toBe(201);
  });

  it("answers 409 link_from_settings and identity_in_use for races, burning the pending signup", async () => {
    for (const [outcome, code] of [["email_in_use", "link_from_settings"], ["identity_in_use", "identity_in_use"]] as const) {
      const h = await harness({ handlers: [["auth_oauth_create_account", () => [{ outcome, user_id: null }]]] });
      const token = await pending(h);
      const response = await post(h, token, { displayName: "Ada" });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code });
      expect(isCleared(response, "spark_oauth_signup")).toBe(true);
      expect((await post(h, token, { displayName: "Ada" })).statusCode).toBe(410);
    }
  });

  it("answers 400 invalid_input when the database rejects a value", async () => {
    const h = await harness({ handlers: [["auth_oauth_create_account", () => dbError("22023")]] });
    const token = await pending(h);
    const response = await post(h, token, { displayName: "Ada" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "invalid_input" });
  });
});

describe("identities", () => {
  const sessionHeader = { cookie: `spark_session=${SESSION}` };

  it("lists identities and whether a password exists", async () => {
    const linkedAt = new Date("2026-01-02T03:04:05.000Z");
    const h = await harness({ handlers: [sessionRows, ["auth_list_identities", () => [{ provider: "github", provider_email: "a@b.co", linked_at: linkedAt, last_login_at: null }]], ["auth_has_password", () => [{ result: true }]]] });
    const response = await h.app.inject({ method: "GET", url: "/api/v1/auth/identities", headers: sessionHeader });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.json()).toEqual({ hasPassword: true, items: [{ provider: "github", email: "a@b.co", linkedAt: linkedAt.toISOString(), lastLoginAt: null }] });
  });

  it("answers 401 without a live session and clears a dead cookie", async () => {
    const h = await harness();
    expect((await h.app.inject({ method: "GET", url: "/api/v1/auth/identities" })).statusCode).toBe(401);
    const dead = await h.app.inject({ method: "GET", url: "/api/v1/auth/identities", headers: sessionHeader });
    expect(dead.statusCode).toBe(401);
    expect(dead.json()).toMatchObject({ code: "session_expired" });
    expect(isCleared(dead, "spark_session")).toBe(true);
  });

  describe("unlink", () => {
    const unlink = async (outcome: string, provider = "github", headers: Record<string, string> = sessionHeader) => {
      const h = await harness({ handlers: [["auth_oauth_unlink", () => [{ result: outcome }]]] });
      return { h, response: await h.app.inject({ method: "DELETE", url: `/api/v1/auth/identities/${provider}`, headers }) };
    };

    it("answers 204 when unlinked", async () => {
      const { h, response } = await unlink("unlinked");
      expect(response.statusCode).toBe(204);
      expect(response.body).toBe("");
      const call = h.calls.find((entry) => entry.sql.includes("auth_oauth_unlink"));
      expect(Buffer.from(call?.params[0] as Buffer).equals(SESSION_HASH)).toBe(true);
      expect(call?.params[1]).toBe("github");
    });

    it("answers 409 last_sign_in_method", async () => {
      const { response } = await unlink("last_sign_in_method");
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: "last_sign_in_method" });
    });

    it("answers 404 not_linked, also for a provider id that does not exist", async () => {
      const missing = await unlink("not_linked");
      expect(missing.response.statusCode).toBe(404);
      expect(missing.response.json()).toMatchObject({ code: "not_linked" });
      const unknown = await unlink("unlinked", "twitter");
      expect(unknown.response.statusCode).toBe(404);
      expect(unknown.h.calls.some((entry) => entry.sql.includes("auth_oauth_unlink"))).toBe(false);
    });

    it("answers 401 without a session or when the session is dead", async () => {
      expect((await unlink("unlinked", "github", {})).response.statusCode).toBe(401);
      const dead = await unlink("no_session");
      expect(dead.response.statusCode).toBe(401);
      expect(isCleared(dead.response, "spark_session")).toBe(true);
    });
  });
});

describe("mock provider routes", () => {
  const form = { "content-type": "application/x-www-form-urlencoded" };

  it("is absent unless OAUTH_MOCK is set", async () => {
    const h = await harness({ providers: [] });
    expect((await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/mock/authorize" })).statusCode).toBe(404);
    expect((await h.app.inject({ method: "POST", url: "/api/v1/auth/oauth/mock/authorize", payload: "a=b", headers: form })).statusCode).toBe(404);
  });

  async function mockHarness(handlers: Array<[string, QueryHandler]> = []) {
    const redis = fakeRedis();
    const { pool, calls } = fakePool(handlers);
    const app = await buildAuthApp({ config: mockConfig, pool, redis: redis.redis, rateLimit: false, logger: false });
    open.push(app);
    return { app, redis, calls, providers: new Map() } as Harness;
  }

  it("runs a full sign-in through the form", async () => {
    const h = await mockHarness([["auth_oauth_sign_in", () => signInRow("signed_in")]]);
    const listing = await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/providers" });
    expect(listing.json().items).toContainEqual({ id: "mock", name: "Mock", enabled: true });
    const started = await begin(h, "mock");
    const authorize = new URL(String(started.response.headers.location));
    expect(authorize.origin).toBe(mockConfig.apiBaseUrl);
    const page = await h.app.inject({ method: "GET", url: `${authorize.pathname}${authorize.search}` });
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.body).toContain(started.state);
    expect(String(page.headers["content-security-policy"])).toContain("form-action 'self' http://localhost:3000");

    const submit = await h.app.inject({
      method: "POST",
      url: "/api/v1/auth/oauth/mock/authorize",
      headers: form,
      payload: new URLSearchParams({
        state: started.state,
        code_challenge: authorize.searchParams.get("code_challenge") ?? "",
        redirect_uri: authorize.searchParams.get("redirect_uri") ?? "",
        subject: "mock-7",
        email: "mock@example.com",
        email_verified: "1",
        display_name: "Mock Seven",
      }).toString(),
    });
    expect(submit.statusCode).toBe(302);
    const back = new URL(String(submit.headers.location));
    expect(`${back.origin}${back.pathname}`).toBe(oauthRedirectUri(mockConfig, "mock"));
    expect(back.searchParams.get("state")).toBe(started.state);
    const code = back.searchParams.get("code") ?? "";
    expect(code).not.toBe("");

    const done = await callback(h, "mock", { state: started.state, cookie: started.cookie, query: `code=${code}` });
    expectRedirect(done, "/workspace");
    const params = h.calls.find((entry) => entry.sql.includes("auth_oauth_sign_in"))?.params ?? [];
    expect([params[0], params[2], params[3], params[4], params[5]]).toEqual(["mock", "mock-7", "mock@example.com", true, "Mock Seven"]);
  });

  it("refuses a redirect_uri other than the configured callback", async () => {
    const h = await mockHarness();
    const started = await begin(h, "mock");
    const challenge = new URL(String(started.response.headers.location)).searchParams.get("code_challenge") ?? "";
    for (const redirect of ["https://evil.example/cb", `${oauthRedirectUri(mockConfig, "mock")}/../x`, `${oauthRedirectUri(mockConfig, "mock")}?x=1`]) {
      const query = new URLSearchParams({ state: started.state, code_challenge: challenge, redirect_uri: redirect }).toString();
      expect((await h.app.inject({ method: "GET", url: `/api/v1/auth/oauth/mock/authorize?${query}` })).statusCode).toBe(400);
      const submit = await h.app.inject({
        method: "POST",
        url: "/api/v1/auth/oauth/mock/authorize",
        headers: form,
        payload: new URLSearchParams({ state: started.state, code_challenge: challenge, redirect_uri: redirect, subject: "s", display_name: "n" }).toString(),
      });
      expect(submit.statusCode).toBe(400);
      expect(submit.headers.location).toBeUndefined();
    }
  });
});

describe("request logging", () => {
  it("never writes the code or the state of an OAuth callback", async () => {
    const lines: string[] = [];
    const logStream = new Writable({ write(chunk, _encoding, done) { lines.push(String(chunk)); done(); } });
    const h = await harness({ logStream, handlers: [["auth_oauth_sign_in", () => signInRow("signed_in")]] });
    const started = await begin(h, "google");
    await callback(h, "google", { state: started.state, cookie: started.cookie, query: "code=SECRET-CODE-123" });
    await h.app.close();
    const output = lines.join("");
    expect(output).toContain("/api/v1/auth/oauth/google/callback");
    expect(output).not.toContain("SECRET-CODE-123");
    expect(output).not.toContain(started.state);
    expect(output).not.toContain(started.cookie);
  });

  it("drops the query only from OAuth URLs", () => {
    expect(redactOAuthUrl("/api/v1/auth/oauth/github/callback?code=a&state=b")).toBe("/api/v1/auth/oauth/github/callback?[redacted]");
    expect(redactOAuthUrl("/api/v1/auth/oauth/providers")).toBe("/api/v1/auth/oauth/providers");
    expect(redactOAuthUrl("/api/v1/projects?limit=5")).toBe("/api/v1/projects?limit=5");
  });
});

describe("route table", () => {
  it("carries the documented rate limits", () => {
    const limit = (method: string, url: string) => OAUTH_ROUTES.find((route) => route.method === method && route.url === url)?.rateLimit;
    expect(limit("GET", "/api/v1/auth/oauth/:provider/start")).toEqual({ max: 20, timeWindow: 600_000 });
    expect(limit("GET", "/api/v1/auth/oauth/:provider/callback")).toEqual({ max: 30, timeWindow: 600_000 });
    expect(limit("POST", "/api/v1/auth/oauth/signup")).toEqual({ max: 10, timeWindow: 600_000 });
  });
});
