import { createHash } from "node:crypto";
import { Writable } from "node:stream";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildAuthApp } from "../src/app.js";
import { loadAuthConfig } from "../src/config.js";
import {
  oauthRedirectUri,
  type NormalizedProfile,
  type OAuthProvider,
  type OAuthProviderId,
} from "../src/modules/oauth/providers.js";
import { createPendingSignup } from "../src/modules/oauth/state.js";
import { fakePool, principalRow, type QueryHandler } from "./fake-pool.js";
import { fakeRedis } from "./fake-redis.js";

// Hardening checks for the OAuth routes (auth process): logging, headers, mock in production, failure cleanup,
// signup confirmation limits and rate-limit enforcement with the real limiter against an in-memory Redis.

const APP = "http://localhost:3000";
const config = loadAuthConfig({ NODE_ENV: "test" });
const mockConfig = loadAuthConfig({ NODE_ENV: "test", OAUTH_MOCK: "1" });
const SESSION = "11".repeat(32);
const SESSION_HASH = createHash("sha256").update(SESSION).digest();

const profile: NormalizedProfile = {
  provider: "google",
  issuer: "https://accounts.google.com",
  subject: "sub-1",
  email: "Ada@Example.com",
  emailVerified: true,
  displayName: "Ada",
  avatarUrl: "https://img.example/a.png",
};

type Stub = OAuthProvider & { fetchProfile: ReturnType<typeof vi.fn> };
function stub(id: OAuthProviderId, result: NormalizedProfile | Error = { ...profile, provider: id }): Stub {
  return {
    id,
    name: id,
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
const signedIn = (outcome = "signed_in"): [string, QueryHandler] => ["auth_oauth_sign_in", () => signInRow(outcome)];

function capture() {
  const lines: string[] = [];
  return { lines, stream: new Writable({ write(chunk, _encoding, done) { lines.push(String(chunk)); done(); } }) };
}

interface Harness {
  app: FastifyInstance;
  redis: ReturnType<typeof fakeRedis>;
  calls: ReturnType<typeof fakePool>["calls"];
}
async function harness(options: {
  handlers?: Array<[string, QueryHandler]>;
  providers?: OAuthProvider[];
  logStream?: Writable;
  redis?: ReturnType<typeof fakeRedis>;
  rateLimit?: boolean;
} = {}): Promise<Harness> {
  const redis = options.redis ?? fakeRedis();
  const { pool, calls } = fakePool(options.handlers ?? []);
  const providers = new Map((options.providers ?? [stub("google"), stub("github")]).map((provider) => [provider.id, provider] as const));
  const app = await buildAuthApp({
    config,
    pool,
    redis: redis.redis,
    rateLimit: options.rateLimit ?? false,
    logger: options.logStream !== undefined,
    ...(options.logStream ? { logStream: options.logStream } : {}),
    oauthProviders: providers,
  });
  open.push(app);
  return { app, redis, calls };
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
  return { response, state: url?.searchParams.get("state") ?? "", cookie: cookieValue(response, "spark_oauth") };
}

async function callback(h: Harness, provider: string, options: { state: string; cookie?: string | null; query?: string; headers?: Record<string, string> }) {
  const cookies = [options.cookie ? `spark_oauth=${options.cookie}` : null, options.headers?.cookie ?? null].filter(Boolean).join("; ");
  return h.app.inject({
    method: "GET",
    url: `/api/v1/auth/oauth/${provider}/callback?${options.query ?? "code=the-code"}&state=${options.state}`,
    headers: { ...options.headers, ...(cookies ? { cookie: cookies } : {}) },
  });
}

async function flow(h: Harness, provider = "google", headers: Record<string, string> = {}) {
  const started = await begin(h, provider, "", headers);
  return { started, response: await callback(h, provider, { state: started.state, cookie: started.cookie, headers }) };
}

function expectRedirect(response: LightMyRequestResponse, path: string) {
  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe(`${APP}${path}`);
  expect(response.headers["cache-control"]).toBe("private, no-store");
}

const revokedHashes = (h: Harness) =>
  h.calls.filter((entry) => entry.sql.includes("auth_revoke_session")).map((entry) => Buffer.from(entry.params[0] as Buffer));

describe("logging", () => {
  it("logs neither the code nor a provider token or message when the exchange fails unexpectedly", async () => {
    const { lines, stream } = capture();
    const h = await harness({ logStream: stream, providers: [stub("google", new Error("access_token=TOKEN-XYZ code=SECRET-CODE-9"))] });
    const started = await begin(h, "google");
    const response = await callback(h, "google", { state: started.state, cookie: started.cookie, query: "code=SECRET-CODE-9" });
    expectRedirect(response, "/login?oauth_error=provider_error");
    await h.app.close();
    const output = lines.join("");
    expect(output).toContain("OAuth provider exchange failed");
    for (const secret of ["TOKEN-XYZ", "SECRET-CODE-9", started.state, started.cookie]) expect(output).not.toContain(secret);
  });

  it("logs only the error class and code when the callback itself fails", async () => {
    const { lines, stream } = capture();
    const h = await harness({ logStream: stream, handlers: [["auth_oauth_sign_in", () => new Error("password=hunter2 email=ada@example.com")]] });
    const { response } = await flow(h);
    expectRedirect(response, "/login?oauth_error=provider_error");
    await h.app.close();
    const output = lines.join("");
    expect(output).toContain("OAuth callback failed");
    for (const secret of ["hunter2", "ada@example.com", "Ada@Example.com"]) expect(output).not.toContain(secret);
  });
});

describe("headers, redirect URIs and the mock provider", () => {
  it("sends Cache-Control: private, no-store on every start and callback answer", async () => {
    const h = await harness({ handlers: [signedIn(), sessionRows] });
    const noStore = (response: LightMyRequestResponse) => expect(response.headers["cache-control"]).toBe("private, no-store");
    const started = await begin(h, "google");
    noStore(started.response);
    noStore((await begin(h, "github", "?intent=nope")).response);
    noStore((await begin(h, "mock")).response);
    noStore((await begin(h, "google", "?intent=link")).response);
    noStore(await callback(h, "google", { state: started.state, cookie: started.cookie }));
    noStore(await callback(h, "google", { state: started.state, cookie: started.cookie }));
    noStore(await callback(h, "nope", { state: "x" }));
    noStore(await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/google/callback" }));
  });

  it("passes the configured callback URL to the provider, whatever the Host header says", async () => {
    const google = stub("google");
    const h = await harness({ providers: [google], handlers: [signedIn()] });
    const { started } = await flow(h, "google", { host: "evil.example", "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" });
    expect(new URL(String(started.response.headers.location)).searchParams.get("redirect_uri")).toBe(oauthRedirectUri(config, "google"));
    expect(google.fetchProfile).toHaveBeenCalledWith(expect.objectContaining({ redirectUri: oauthRedirectUri(config, "google") }));
  });

  it("registers no mock route and lists no mock provider in production, even with OAUTH_MOCK in the config", async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const app = await buildAuthApp({ config: mockConfig, pool: fakePool().pool, redis: fakeRedis().redis, rateLimit: false, logger: false });
      open.push(app);
      for (const method of ["GET", "POST"] as const) {
        expect(app.hasRoute({ method, url: "/api/v1/auth/oauth/mock/authorize" })).toBe(false);
      }
      expect((await app.inject({ method: "GET", url: "/api/v1/auth/oauth/mock/start" })).statusCode).toBe(404);
      const listing = await app.inject({ method: "GET", url: "/api/v1/auth/oauth/providers" });
      expect(listing.json().items.map((item: { id: string }) => item.id)).not.toContain("mock");
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  });
});

describe("failure paths that throw", () => {
  it("burns the state, clears the cookies and goes to the settings page when a link flow throws", async () => {
    const h = await harness({ handlers: [sessionRows, ["auth_oauth_link", () => new Error("boom")]] });
    const headers = { cookie: `spark_session=${SESSION}` };
    const started = await begin(h, "google", "?intent=link", headers);
    const response = await callback(h, "google", { state: started.state, cookie: started.cookie, headers });
    expectRedirect(response, "/settings/account?oauth_error=provider_error");
    expect(isCleared(response, "spark_oauth")).toBe(true);
    expect(isCleared(response, "spark_oauth_signup")).toBe(true);
    expect(h.redis.data.has(`oauth:state:${started.cookie}`)).toBe(false);
  });

  it("clears the cookies when Redis fails while taking the state", async () => {
    const redis = fakeRedis();
    const h = await harness({ redis });
    const started = await begin(h, "google");
    redis.failGetdel(true);
    const response = await callback(h, "google", { state: started.state, cookie: started.cookie });
    expectRedirect(response, "/login?oauth_error=provider_error");
    expect(isCleared(response, "spark_oauth")).toBe(true);
    expect(cookieNamed(response, "spark_session")).toBeUndefined();
  });
});

describe("sign-in success paths", () => {
  const stale = "ab".repeat(32);

  for (const outcome of ["signed_in", "linked_and_signed_in"]) {
    it(`clears a stale spark_oauth_signup cookie on ${outcome}`, async () => {
      const h = await harness({ handlers: [signedIn(outcome)] });
      const { response } = await flow(h, "google", { cookie: `spark_oauth_signup=${stale}` });
      expect(response.statusCode).toBe(302);
      expect(isCleared(response, "spark_oauth_signup")).toBe(true);
      expect(isCleared(response, "spark_oauth")).toBe(true);
      expect(cookieValue(response, "spark_session")).toMatch(/^[0-9a-f]{64}$/u);
    });
  }

  it("revokes the new session when revoking the previous one throws after sign-in created it", async () => {
    const h = await harness({
      handlers: [signedIn(), ["auth_revoke_session", (_sql, params) => (Buffer.from(params[0] as Buffer).equals(SESSION_HASH) ? new Error("revoke failed") : [])]],
    });
    const { response } = await flow(h, "google", { cookie: `spark_session=${SESSION}` });
    expectRedirect(response, "/login?oauth_error=provider_error");
    expect(cookieNamed(response, "spark_session")).toBeUndefined();
    const created = h.calls.find((entry) => entry.sql.includes("auth_oauth_sign_in"))?.params[7] as Buffer;
    expect(revokedHashes(h).some((hash) => hash.equals(created))).toBe(true);
  });

  it("revokes the new session when the outcome carries no principal", async () => {
    const h = await harness({ handlers: [["auth_oauth_sign_in", () => signInRow("signed_in", false)]] });
    const { response } = await flow(h);
    expectRedirect(response, "/login?oauth_error=provider_error");
    const created = h.calls.find((entry) => entry.sql.includes("auth_oauth_sign_in"))?.params[7] as Buffer;
    expect(revokedHashes(h).some((hash) => hash.equals(created))).toBe(true);
  });
});

describe("signup confirmation", () => {
  const created = [{ outcome: "created", ...principalRow, email: "ada@example.com", platform_roles: [], email_verified: false }];
  const noEmail: NormalizedProfile = { ...profile, provider: "github", email: null, emailVerified: false };
  const taken: [string, QueryHandler] = ["auth_oauth_create_account", () => [{ outcome: "email_in_use", user_id: null }]];
  const post = (h: Harness, token: string, payload: unknown, session?: string) =>
    h.app.inject({
      method: "POST",
      url: "/api/v1/auth/oauth/signup",
      payload: payload as object,
      headers: { cookie: [`spark_oauth_signup=${token}`, session ? `spark_session=${session}` : null].filter(Boolean).join("; ") },
    });

  it("revokes a session presented with the confirmation", async () => {
    const h = await harness({ handlers: [["auth_oauth_create_account", () => created]] });
    const token = await createPendingSignup(h.redis.redis, profile);
    const response = await post(h, token, { displayName: "Ada" }, SESSION);
    expect(response.statusCode).toBe(201);
    expect(revokedHashes(h).some((hash) => hash.equals(SESSION_HASH))).toBe(true);
    expect(cookieValue(response, "spark_session")).not.toBe(SESSION);
  });

  it("accepts a padded display name that trims to 100 characters, and refuses one that trims to more", async () => {
    const h = await harness({ handlers: [["auth_oauth_create_account", () => created]] });
    const token = await createPendingSignup(h.redis.redis, profile);
    const tooLong = await post(h, token, { displayName: ` ${"x".repeat(101)} ` });
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json()).toMatchObject({ code: "invalid_display_name" });
    const padded = await post(h, token, { displayName: `  ${"x".repeat(100)}  ` });
    expect(padded.statusCode).toBe(201);
    expect(h.calls.find((entry) => entry.sql.includes("auth_oauth_create_account"))?.params[5]).toBe("x".repeat(100));
  });

  it("still answers 201 with the session when Redis fails while consuming the pending signup", async () => {
    const h = await harness({ handlers: [["auth_oauth_create_account", () => created]] });
    const token = await createPendingSignup(h.redis.redis, profile);
    h.redis.failGetdel(true);
    const response = await post(h, token, { displayName: "Ada" });
    expect(response.statusCode).toBe(201);
    expect(cookieValue(response, "spark_session")).toMatch(/^[0-9a-f]{64}$/u);
    expect(isCleared(response, "spark_oauth_signup")).toBe(true);
  });

  it("logs a fixed message, without the Redis error text, when consuming the pending signup fails", async () => {
    const { lines, stream } = capture();
    const h = await harness({ logStream: stream, handlers: [["auth_oauth_create_account", () => created]] });
    const token = await createPendingSignup(h.redis.redis, profile);
    h.redis.failGetdel(true);
    await post(h, token, { displayName: "Ada" });
    await h.app.close();
    const output = lines.join("");
    expect(output).toContain("Could not clear the pending OAuth signup");
    expect(output).not.toContain("redis down");
  });

  it("revokes the new session when it cannot be delivered", async () => {
    const h = await harness({
      handlers: [["auth_oauth_create_account", () => created], ["auth_revoke_session", (_sql, params) => (Buffer.from(params[0] as Buffer).equals(SESSION_HASH) ? new Error("revoke failed") : [])]],
    });
    const token = await createPendingSignup(h.redis.redis, profile);
    const response = await post(h, token, { displayName: "Ada" }, SESSION);
    expect(response.statusCode).toBe(500);
    expect(cookieNamed(response, "spark_session")).toBeUndefined();
    const createdHash = h.calls.find((entry) => entry.sql.includes("auth_oauth_create_account"))?.params[7] as Buffer;
    expect(revokedHashes(h).some((hash) => hash.equals(createdHash))).toBe(true);
  });

  it("burns the pending signup after three typed-email 409 answers, then answers 410", async () => {
    const h = await harness({ handlers: [taken] });
    const token = await createPendingSignup(h.redis.redis, noEmail);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const response = await post(h, token, { displayName: "Ada", email: `taken${attempt}@example.com` });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: "email_in_use" });
    }
    const fourth = await post(h, token, { displayName: "Ada", email: "another@example.com" });
    expect(fourth.statusCode).toBe(410);
    expect(fourth.json()).toMatchObject({ code: "signup_expired" });
    // Both the pending record and its counter are gone.
    expect([...h.redis.data.keys()].filter((key) => key.startsWith("oauth:signup"))).toEqual([]);
    expect(h.calls.filter((entry) => entry.sql.includes("auth_oauth_create_account"))).toHaveLength(3);
  });

  it("gives the attempt counter the ten-minute TTL", async () => {
    const h = await harness({ handlers: [taken] });
    const token = await createPendingSignup(h.redis.redis, noEmail);
    await post(h, token, { displayName: "Ada", email: "taken@example.com" });
    const counter = [...h.redis.data.entries()].find(([key]) => key.startsWith("oauth:signup-attempts:"));
    expect(counter?.[1]).toMatchObject({ value: "1", ttl: 600 });
  });

  it("lets at most three parallel typed-email attempts reach the database", async () => {
    const h = await harness({ handlers: [taken] });
    const token = await createPendingSignup(h.redis.redis, noEmail);
    const responses = await Promise.all(Array.from({ length: 8 }, (_, index) => post(h, token, { displayName: "Ada", email: `taken${index}@example.com` })));
    expect(responses.filter((response) => response.statusCode === 409)).toHaveLength(3);
    expect(responses.filter((response) => response.statusCode === 410)).toHaveLength(5);
    expect(h.calls.filter((entry) => entry.sql.includes("auth_oauth_create_account"))).toHaveLength(3);
  });

  it("does not count attempts for a provider-supplied email", async () => {
    const h = await harness({ handlers: [["auth_oauth_create_account", () => created]] });
    const token = await createPendingSignup(h.redis.redis, profile);
    expect((await post(h, token, { displayName: "Ada" })).statusCode).toBe(201);
    expect([...h.redis.data.keys()].some((key) => key.includes("attempts"))).toBe(false);
  });

  it("keeps the pending signup after two typed-email conflicts", async () => {
    const h = await harness({ handlers: [taken] });
    const token = await createPendingSignup(h.redis.redis, noEmail);
    for (let attempt = 0; attempt < 2; attempt += 1) await post(h, token, { displayName: "Ada", email: "taken@example.com" });
    const get = await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/signup", headers: { cookie: `spark_oauth_signup=${token}` } });
    expect(get.statusCode).toBe(200);
  });
});

describe("rate limits are enforced", () => {
  const limited = () => harness({ redis: fakeRedis({ limiter: true }), rateLimit: true, handlers: [signedIn()] });

  it("answers the 21st start within the window with a redirect to the login page", async () => {
    const h = await limited();
    for (let index = 0; index < 20; index += 1) expect((await begin(h, "google")).response.statusCode).toBe(302);
    const over = await h.app.inject({ method: "GET", url: "/api/v1/auth/oauth/google/start", headers: { cookie: `spark_oauth_signup=${"ab".repeat(32)}` } });
    expectRedirect(over, "/login?oauth_error=rate_limited");
    expect(over.headers["retry-after"]).toBeDefined();
    expect(isCleared(over, "spark_oauth")).toBe(true);
    expect(isCleared(over, "spark_oauth_signup")).toBe(true);
    expect(h.redis.data.size).toBe(20);
  });

  it("treats HEAD like GET when a start is rate limited", async () => {
    const h = await limited();
    for (let index = 0; index < 20; index += 1) await h.app.inject({ method: "HEAD", url: "/api/v1/auth/oauth/google/start" });
    const over = await h.app.inject({ method: "HEAD", url: "/api/v1/auth/oauth/google/start" });
    expect(over.statusCode).toBe(302);
    expect(over.headers.location).toBe(`${APP}/login?oauth_error=rate_limited`);
  });

  it("answers the 31st callback within the window with a redirect to the login page", async () => {
    const h = await limited();
    for (let index = 0; index < 30; index += 1) expect((await callback(h, "google", { state: "x" })).statusCode).toBe(302);
    const over = await callback(h, "google", { state: "x" });
    expectRedirect(over, "/login?oauth_error=rate_limited");
    expect(over.headers["retry-after"]).toBeDefined();
  });

  it("keeps the JSON 429 for the 11th signup confirmation", async () => {
    const h = await limited();
    const post = () => h.app.inject({ method: "POST", url: "/api/v1/auth/oauth/signup", payload: { displayName: "Ada" } });
    for (let index = 0; index < 10; index += 1) expect((await post()).statusCode).toBe(410);
    const over = await post();
    expect(over.statusCode).toBe(429);
    expect(over.headers["content-type"]).toContain("application/problem+json");
    expect(over.headers.location).toBeUndefined();
    expect(over.headers["retry-after"]).toBeDefined();
  });
});
