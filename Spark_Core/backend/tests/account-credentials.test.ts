import { createHash } from "node:crypto";
import type { Redis } from "ioredis";
import { afterEach, describe, expect, it } from "vitest";

import { buildAuthApp } from "../src/app.js";
import { loadAuthConfig } from "../src/config.js";
import { hashPassword, verifyPassword } from "../src/infrastructure/database/password.js";
import { ACCOUNT_ROUTES } from "../src/routes/account-routes.js";
import { deviceLabel } from "../src/routes/device-label.js";
import { fakePool, principalRow, type QueryHandler } from "./fake-pool.js";

const config = loadAuthConfig({ NODE_ENV: "test" });
const token = "ab".repeat(32);
const sha = (value: string) => createHash("sha256").update(value).digest();
const cookie = `spark_session=${"c".repeat(64)}`;
const open: Array<{ close(): Promise<unknown> }> = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((app) => app.close()));
});

async function harness(handlers: Array<[string, QueryHandler]> = [], redis?: Redis) {
  const { pool, calls } = fakePool(handlers);
  const app = await buildAuthApp({ config, pool, ...(redis ? { redis } : {}), rateLimit: false, logger: false });
  open.push(app);
  return { app, calls, called: (fragment: string) => calls.filter((call) => call.sql.includes(fragment)) };
}

const session = (overrides: Record<string, unknown> = {}) => ({
  id: "11111111-1111-4111-8111-111111111111",
  created_at: new Date("2026-01-01T00:00:00Z"),
  last_seen_at: new Date("2026-01-02T00:00:00Z"),
  expires_at: new Date("2026-01-08T00:00:00Z"),
  auth_method: "password",
  user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  current: true,
  ...overrides,
});
const other = (id = "22222222-2222-4222-8222-222222222222") => session({ id, current: false, user_agent: null, auth_method: "oauth" });

/**
 * Minimal MULTI fake: INCR then EXPIRE ... NX then TTL, applied atomically in exec(). `expiries` records each
 * EXPIRE (key, seconds, mode) so tests can assert the window is only set on the first hit.
 */
function multiRedis(store: Map<string, number>, keys: string[], ttlSeconds: number, expiries: Array<{ key: string; seconds: number; mode: unknown; applied: boolean }> = []) {
  const ttls = new Map<string, number>();
  return {
    multi() {
      const ops: Array<() => unknown> = [];
      const chain = {
        incr(key: string) { ops.push(() => { keys.push(key); const next = (store.get(key) ?? 0) + 1; store.set(key, next); return next; }); return chain; },
        expire(key: string, seconds: number, mode: unknown) {
          ops.push(() => { const applied = mode !== "NX" || !ttls.has(key); if (applied) ttls.set(key, seconds); expiries.push({ key, seconds, mode, applied }); return applied ? 1 : 0; });
          return chain;
        },
        ttl(key: string) { ops.push(() => ttls.get(key) === undefined ? -1 : ttlSeconds); return chain; },
        async exec() { return ops.map((op) => [null, op()]); },
      };
      return chain;
    },
  } as unknown as Redis;
}

describe("POST /api/v1/auth/email-verification", () => {
  const url = "/api/v1/auth/email-verification";

  it("queues a verification email", async () => {
    const { app, called } = await harness([["auth_request_email_verification", () => [{ result: "queued" }]]]);
    const response = await app.inject({ method: "POST", url, headers: { cookie } });
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ status: "queued" });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(called("auth_request_email_verification")[0]?.params[0]).toEqual(sha("c".repeat(64)));
  });

  it("answers 200 verified when the address is already verified", async () => {
    const { app } = await harness([["auth_request_email_verification", () => [{ result: "already_verified" }]]]);
    const response = await app.inject({ method: "POST", url, headers: { cookie } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "verified" });
  });

  it("answers 401 without a session or when the session is dead", async () => {
    const { app, calls } = await harness([["auth_request_email_verification", () => [{ result: "no_session" }]]]);
    const anonymous = await app.inject({ method: "POST", url });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toMatchObject({ code: "unauthenticated" });
    expect(calls).toHaveLength(0);
    const dead = await app.inject({ method: "POST", url, headers: { cookie } });
    expect(dead.statusCode).toBe(401);
    expect(dead.json()).toMatchObject({ code: "session_expired" });
  });
});

describe("POST /api/v1/auth/email-verification/confirm", () => {
  const url = "/api/v1/auth/email-verification/confirm";
  const outcome = (value: string): [string, QueryHandler] => ["auth_verify_email", () => [{ outcome: value, user_id: principalRow.user_id }]];

  it.each([
    ["verified", 200, { status: "verified" }],
    ["already_verified", 200, { status: "verified" }],
    ["expired_token", 410, { code: "token_expired" }],
    ["invalid_token", 400, { code: "invalid_token" }],
  ])("maps %s to %i", async (value, status, body) => {
    const { app, called } = await harness([outcome(value)]);
    const response = await app.inject({ method: "POST", url, payload: { token } });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject(body);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(called("auth_verify_email")[0]?.params[0]).toEqual(sha(token));
  });

  it("rejects malformed tokens, missing tokens and unknown keys before the database", async () => {
    const { app, calls } = await harness([outcome("verified")]);
    for (const payload of [{ token: "short" }, { token: token.toUpperCase() }, {}, { token, extra: 1 }]) {
      expect((await app.inject({ method: "POST", url, payload })).statusCode).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("maps the database's invalid-token error to 400 without leaking other messages", async () => {
    const { app } = await harness([["auth_verify_email", () => Object.assign(new Error("Invalid token"), { code: "22023" })]]);
    const response = await app.inject({ method: "POST", url, payload: { token } });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "invalid_input", detail: "Invalid token." });
    const { app: second } = await harness([["auth_verify_email", () => Object.assign(new Error("secret internals"), { code: "22023" })]]);
    expect((await second.inject({ method: "POST", url, payload: { token } })).json().detail).not.toContain("secret");
  });
});

describe("POST /api/v1/auth/email-verification/invitation", () => {
  const url = "/api/v1/auth/email-verification/invitation";
  const invitation = (value: string): [string, QueryHandler] => ["auth_verify_email_by_invitation", () => [{ result: value }]];
  const live: [string, QueryHandler] = ["auth_session_principal", () => [principalRow]];

  it("authenticates the cookie before asking the database about the invitation", async () => {
    const { app, called } = await harness([invitation("invalid_invitation")]);
    expect((await app.inject({ method: "POST", url, payload: { token } })).statusCode).toBe(401);
    const dead = await app.inject({ method: "POST", url, payload: { token }, headers: { cookie } });
    expect(dead.statusCode).toBe(401);
    expect(dead.json()).toMatchObject({ code: "session_expired" });
    expect(called("auth_verify_email_by_invitation")).toHaveLength(0);
  });

  it.each([
    ["verified", 200, { status: "verified" }],
    ["already_verified", 200, { status: "verified" }],
    ["mismatch", 409, { code: "email_mismatch" }],
    ["invalid_invitation", 404, { code: "invalid_invitation" }],
  ])("maps %s to %i", async (value, status, body) => {
    const { app, called } = await harness([live, invitation(value)]);
    const response = await app.inject({ method: "POST", url, payload: { token }, headers: { cookie } });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject(body);
    const call = called("auth_verify_email_by_invitation")[0];
    expect(call?.params).toEqual([sha("c".repeat(64)), sha(token)]);
  });
});

describe("POST /api/v1/auth/password/forgot", () => {
  const url = "/api/v1/auth/password/forgot";

  it("answers the same 202 and calls the database once for known and unknown emails", async () => {
    const { app, called } = await harness([["auth_request_password_reset", () => []]]);
    const bodies: unknown[] = [];
    for (const email of ["known@example.com", "nobody@example.com"]) {
      const response = await app.inject({ method: "POST", url, payload: { email } });
      expect(response.statusCode).toBe(202);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      bodies.push(response.body);
    }
    expect(bodies[0]).toBe(bodies[1]);
    expect(JSON.parse(String(bodies[0]))).toEqual({ status: "sent_if_exists" });
    expect(called("auth_request_password_reset")).toHaveLength(2);
    expect(called("auth_request_password_reset")[0]?.params).toEqual(["known@example.com"]);
  });

  it("normalizes the email and rejects bad bodies", async () => {
    const { app, called } = await harness();
    expect((await app.inject({ method: "POST", url, payload: { email: "Known@Example.COM" } })).statusCode).toBe(202);
    expect(called("auth_request_password_reset")[0]?.params).toEqual(["known@example.com"]);
    for (const payload of [{}, { email: "not-an-email" }, { email: "a@example.com", extra: true }]) {
      expect((await app.inject({ method: "POST", url, payload })).statusCode).toBe(400);
    }
  });

  it("limits per email with a hashed Redis key and never stores the raw address", async () => {
    const store = new Map<string, number>();
    const keys: string[] = [];
    const redis = multiRedis(store, keys, 1800);
    const { app, called } = await harness([], redis);
    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      statuses.push((await app.inject({ method: "POST", url, payload: { email: "Target@Example.com" } })).statusCode);
    }
    expect(statuses).toEqual([202, 202, 202, 429]);
    expect(called("auth_request_password_reset")).toHaveLength(3);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(key).not.toContain("target");
      expect(key).toContain(createHash("sha256").update("target@example.com").digest("hex"));
    }
    const limited = await app.inject({ method: "POST", url, payload: { email: "target@example.com" } });
    expect(limited.headers["retry-after"]).toBe("1800");
    // A different address has its own bucket.
    expect((await app.inject({ method: "POST", url, payload: { email: "someone@example.com" } })).statusCode).toBe(202);
  });
});

describe("POST /api/v1/auth/password/reset", () => {
  const url = "/api/v1/auth/password/reset";
  const password = "a-brand-new-password-1";

  it("hashes the new password and maps outcomes without creating a session", async () => {
    const { app, called } = await harness([["auth_reset_password", () => [{ result: "reset" }]]]);
    const response = await app.inject({ method: "POST", url, payload: { token, password } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "reset" });
    expect(response.headers["set-cookie"]).toBeUndefined();
    const [tokenHash, stored] = called("auth_reset_password")[0]!.params as [Buffer, string];
    expect(tokenHash).toEqual(sha(token));
    expect(stored).not.toContain(password);
    expect(await verifyPassword(stored, password)).toBe(true);
  });

  it.each([
    ["expired_token", 410, "token_expired"],
    ["invalid_token", 400, "invalid_token"],
  ])("maps %s to %i", async (value, status, code) => {
    const { app } = await harness([["auth_reset_password", () => [{ result: value }]]]);
    const response = await app.inject({ method: "POST", url, payload: { token, password } });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code });
  });

  it("answers 400 weak_password without calling the database", async () => {
    const { app, calls } = await harness();
    for (const weak of ["short", "é".repeat(600)]) {
      const response = await app.inject({ method: "POST", url, payload: { token, password: weak } });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ code: "weak_password" });
    }
    expect(calls).toHaveLength(0);
  });

  it("rejects malformed tokens and unknown keys", async () => {
    const { app } = await harness();
    for (const payload of [{ token: "x", password }, { password }, { token, password, extra: 1 }]) {
      expect((await app.inject({ method: "POST", url, payload })).statusCode).toBe(400);
    }
  });

  it("maps a malformed-password database error to 400", async () => {
    const { app } = await harness([["auth_reset_password", () => Object.assign(new Error("Invalid password"), { code: "22023" })]]);
    const response = await app.inject({ method: "POST", url, payload: { token, password } });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "invalid_input", detail: "Invalid password." });
  });
});

describe("POST /api/v1/auth/password/change", () => {
  const url = "/api/v1/auth/password/change";
  const newPassword = "a-brand-new-password-1";
  const withPassword = async () => ["auth_password_for_change", () => [{ user_id: principalRow.user_id, password_hash: hashed }]] as [string, QueryHandler];
  let hashed = "";

  it("requires the current password when one exists", async () => {
    hashed = await hashPassword("the-current-password");
    const { app, called } = await harness([["auth_list_sessions", () => [session()]], await withPassword(), ["auth_change_password", () => [{ result: "changed" }]]]);
    for (const payload of [{ newPassword }, { currentPassword: "not-the-password", newPassword }]) {
      const response = await app.inject({ method: "POST", url, payload, headers: { cookie } });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ code: "wrong_password" });
    }
    expect(called("auth_change_password")).toHaveLength(0);
  });

  it("changes the password and reports how many other sessions end", async () => {
    hashed = await hashPassword("the-current-password");
    const { app, called } = await harness([
      ["auth_list_sessions", () => [session(), other(), other("33333333-3333-4333-8333-333333333333")]],
      await withPassword(),
      ["auth_change_password", () => [{ result: "changed" }]],
    ]);
    const response = await app.inject({ method: "POST", url, payload: { currentPassword: "the-current-password", newPassword }, headers: { cookie } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "changed", otherSessionsRevoked: 2 });
    const [hash, stored] = called("auth_change_password")[0]!.params as [Buffer, string];
    expect(hash).toEqual(sha("c".repeat(64)));
    expect(await verifyPassword(stored, newPassword)).toBe(true);
  });

  it("lets an account without a password set its first one, without a current password", async () => {
    const { app } = await harness([["auth_list_sessions", () => [session()]], ["auth_password_for_change", () => []], ["auth_change_password", () => [{ result: "changed" }]]]);
    const response = await app.inject({ method: "POST", url, payload: { newPassword }, headers: { cookie } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "changed", otherSessionsRevoked: 0 });
  });

  it("answers 401 without a live session and 400 for a weak new password", async () => {
    const { app, called } = await harness([["auth_list_sessions", () => []]]);
    expect((await app.inject({ method: "POST", url, payload: { newPassword } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url, payload: { newPassword }, headers: { cookie } })).statusCode).toBe(401);
    expect(called("auth_change_password")).toHaveLength(0);
    const { app: live } = await harness([["auth_list_sessions", () => [session()]]]);
    const weak = await live.inject({ method: "POST", url, payload: { currentPassword: "x", newPassword: "short" }, headers: { cookie } });
    expect(weak.statusCode).toBe(400);
    expect(weak.json()).toMatchObject({ code: "weak_password" });
  });

  it("answers 401 when the session ends before the change commits", async () => {
    const { app } = await harness([["auth_list_sessions", () => [session()]], ["auth_password_for_change", () => []], ["auth_change_password", () => [{ result: "no_session" }]]]);
    const response = await app.inject({ method: "POST", url, payload: { newPassword }, headers: { cookie } });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: "session_expired" });
  });
});

describe("session management", () => {
  it("lists the caller's sessions with a device label", async () => {
    const { app } = await harness([["auth_list_sessions", () => [session(), other()]]]);
    const response = await app.inject({ method: "GET", url: "/api/v1/auth/sessions", headers: { cookie } });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.json()).toEqual({
      items: [
        { id: "11111111-1111-4111-8111-111111111111", createdAt: "2026-01-01T00:00:00.000Z", lastSeenAt: "2026-01-02T00:00:00.000Z", expiresAt: "2026-01-08T00:00:00.000Z", method: "password", device: "Chrome on Windows", current: true },
        { id: "22222222-2222-4222-8222-222222222222", createdAt: "2026-01-01T00:00:00.000Z", lastSeenAt: "2026-01-02T00:00:00.000Z", expiresAt: "2026-01-08T00:00:00.000Z", method: "oauth", device: null, current: false },
      ],
    });
  });

  it("answers 401 when listing without a live session", async () => {
    const { app } = await harness([["auth_list_sessions", () => []]]);
    expect((await app.inject({ method: "GET", url: "/api/v1/auth/sessions" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/v1/auth/sessions", headers: { cookie } })).statusCode).toBe(401);
  });

  it("revokes another session with 204 and leaves the cookie alone", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    const { app, called } = await harness([["auth_list_sessions", () => [session(), other(id)]], ["auth_revoke_session_by_id", () => [{ result: "revoked" }]]]);
    const response = await app.inject({ method: "DELETE", url: `/api/v1/auth/sessions/${id}`, headers: { cookie } });
    expect(response.statusCode).toBe(204);
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(called("auth_revoke_session_by_id")[0]?.params).toEqual([sha("c".repeat(64)), id]);
  });

  it("clears the cookie when the current session is revoked", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const { app } = await harness([["auth_list_sessions", () => [session()]], ["auth_revoke_session_by_id", () => [{ result: "revoked" }]]]);
    const response = await app.inject({ method: "DELETE", url: `/api/v1/auth/sessions/${id}`, headers: { cookie } });
    expect(response.statusCode).toBe(204);
    expect(String(response.headers["set-cookie"])).toMatch(/^spark_session=;.*Max-Age=0/);
  });

  it("answers 404 for an unknown or foreign session id and 400 for a malformed one", async () => {
    const { app } = await harness([["auth_list_sessions", () => [session()]], ["auth_revoke_session_by_id", () => [{ result: "not_found" }]]]);
    const missing = await app.inject({ method: "DELETE", url: "/api/v1/auth/sessions/99999999-9999-4999-8999-999999999999", headers: { cookie } });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ code: "session_not_found" });
    expect((await app.inject({ method: "DELETE", url: "/api/v1/auth/sessions/not-a-uuid", headers: { cookie } })).statusCode).toBe(400);
  });

  it("revokes every other session and reports the count", async () => {
    const { app, called } = await harness([["auth_list_sessions", () => [session()]], ["auth_revoke_other_sessions", () => [{ result: 3 }]]]);
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/sessions/revoke-others", headers: { cookie } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ revoked: 3 });
    expect(called("auth_revoke_other_sessions")[0]?.params).toEqual([sha("c".repeat(64))]);
    const { app: dead } = await harness([["auth_list_sessions", () => []]]);
    expect((await dead.inject({ method: "POST", url: "/api/v1/auth/sessions/revoke-others", headers: { cookie } })).statusCode).toBe(401);
  });
});

describe("sign-in session metadata", () => {
  it("stores the request's user agent with the new session", async () => {
    const hash = await hashPassword("the-right-password");
    const { app, called } = await harness([
      ["auth_password_login", () => [{ user_id: principalRow.user_id, password_hash: hash, status: "active" }]],
      ["auth_start_session", () => [principalRow]],
    ]);
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-in", payload: { email: "a@example.com", password: "the-right-password" }, headers: { "user-agent": "TestAgent/1.0" } });
    expect(response.statusCode).toBe(200);
    expect(response.json().user).toMatchObject({ emailVerified: true });
    expect(called("auth_start_session")[0]?.params[3]).toBe("TestAgent/1.0");
  });

  it("reports a new sign-up as unverified", async () => {
    const { app } = await harness([["auth_register_password", () => [{ user_id: principalRow.user_id }]]]);
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-up", payload: { displayName: "N", email: "n@example.com", password: "a-long-password-123" } });
    expect(response.json().user).toMatchObject({ emailVerified: false });
  });
});

describe("account route table", () => {
  it("gives every credential-bearing route a rate limit and keys signed-in routes on the session", () => {
    const limited = ACCOUNT_ROUTES.filter((route) => route.rateLimit);
    expect(limited.map((route) => `${route.method} ${route.url}`)).toEqual([
      "POST /api/v1/auth/email-verification",
      "POST /api/v1/auth/email-verification/confirm",
      "POST /api/v1/auth/email-verification/invitation",
      "POST /api/v1/auth/password/forgot",
      "POST /api/v1/auth/password/reset",
      "POST /api/v1/auth/password/change",
      "DELETE /api/v1/auth/sessions/:id",
      "POST /api/v1/auth/sessions/revoke-others",
    ]);
    const byUrl = Object.fromEntries(ACCOUNT_ROUTES.map((route) => [route.url, route.rateLimit]));
    expect(byUrl["/api/v1/auth/email-verification"]).toMatchObject({ max: 3, timeWindow: 3_600_000 });
    expect(byUrl["/api/v1/auth/email-verification/confirm"]).toMatchObject({ max: 10, timeWindow: 600_000 });
    expect(byUrl["/api/v1/auth/password/forgot"]).toMatchObject({ max: 5, timeWindow: 3_600_000 });
    expect(byUrl["/api/v1/auth/password/reset"]).toMatchObject({ max: 10, timeWindow: 600_000 });
    expect(byUrl["/api/v1/auth/password/change"]).toMatchObject({ max: 5, timeWindow: 600_000 });
    expect(byUrl["/api/v1/auth/password/change"]?.keyGenerator).toBeTypeOf("function");
    expect(byUrl["/api/v1/auth/email-verification"]?.keyGenerator).toBeTypeOf("function");
  });
});

describe("deviceLabel", () => {
  it.each([
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36", "Chrome on Windows"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0", "Edge on Windows"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15", "Safari on macOS"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0", "Firefox on Linux"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1", "Safari on iOS"],
    ["Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36", "Chrome on Android"],
    ["curl/8.0", null],
    ["", null],
  ])("labels %s", (agent, label) => {
    expect(deviceLabel(agent)).toBe(label);
  });
  it("is null without a user agent", () => {
    expect(deviceLabel(null)).toBeNull();
  });
});

describe("per-user rate limits", () => {
  const cookieA = `spark_session=${"a".repeat(64)}`;
  const cookieB = `spark_session=${"b".repeat(64)}`;
  const otherUser = "99999999-9999-4999-8999-999999999999";

  function fakeRedis() {
    const store = new Map<string, number>();
    const keys: string[] = [];
    const redis = multiRedis(store, keys, 900);
    return { redis, keys };
  }
  // Two sessions (cookies a and b) belong to the same user; cookie c belongs to someone else.
  const principals: [string, QueryHandler] = ["auth_session_principal", (_sql, params) => {
    const hash = (params[0] as Buffer).toString("hex");
    const user = hash === sha("c".repeat(64)).toString("hex") ? otherUser : principalRow.user_id;
    return [{ ...principalRow, user_id: user }];
  }];

  it("shares one resend bucket (3/hour) across a user's sessions, with Retry-After and no-store", async () => {
    const { redis, keys } = fakeRedis();
    const { app, called } = await harness([principals, ["auth_request_email_verification", () => [{ result: "queued" }]]], redis);
    const url = "/api/v1/auth/email-verification";
    const statuses: number[] = [];
    for (const c of [cookieA, cookieB, cookieA, cookieB]) statuses.push((await app.inject({ method: "POST", url, headers: { cookie: c } })).statusCode);
    expect(statuses).toEqual([202, 202, 202, 429]);
    const limited = await app.inject({ method: "POST", url, headers: { cookie: cookieB } });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBe("900");
    expect(limited.headers["cache-control"]).toBe("private, no-store");
    expect(limited.json()).toMatchObject({ code: "rate_limit_exceeded" });
    expect(called("auth_request_email_verification")).toHaveLength(3);
    expect(keys.every((key) => key === `spark-auth-resend-verification:${principalRow.user_id}`)).toBe(true);
    // Another user is unaffected.
    expect((await app.inject({ method: "POST", url, headers: { cookie: `spark_session=${"c".repeat(64)}` } })).statusCode).toBe(202);
  });

  it("shares one change-password bucket (5 per 10 minutes) across a user's sessions", async () => {
    const { redis } = fakeRedis();
    const { app, called } = await harness([principals, ["auth_list_sessions", () => [session()]], ["auth_password_for_change", () => []], ["auth_change_password", () => [{ result: "changed" }]]], redis);
    const url = "/api/v1/auth/password/change";
    const payload = { newPassword: "a-brand-new-password-1" };
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await app.inject({ method: "POST", url, payload, headers: { cookie: i % 2 ? cookieA : cookieB } })).statusCode);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    expect(called("auth_change_password")).toHaveLength(5);
  });

  it("sets the window only on the bucket's first hit, with INCR and EXPIRE NX in one transaction", async () => {
    const store = new Map<string, number>();
    const expiries: Array<{ key: string; seconds: number; mode: unknown; applied: boolean }> = [];
    const redis = multiRedis(store, [], 900, expiries);
    const { app } = await harness([principals, ["auth_request_email_verification", () => [{ result: "queued" }]]], redis);
    for (let i = 0; i < 3; i += 1) await app.inject({ method: "POST", url: "/api/v1/auth/email-verification", headers: { cookie: cookieA } });
    expect(expiries).toHaveLength(3);
    expect(expiries.every((entry) => entry.mode === "NX" && entry.seconds === 3600)).toBe(true);
    expect(expiries.map((entry) => entry.applied)).toEqual([true, false, false]);
  });

  it("answers 401 for a dead session instead of spending a bucket, and fails closed when Redis is down", async () => {
    const { redis, keys } = fakeRedis();
    const dead = await harness([["auth_session_principal", () => []]], redis);
    expect((await dead.app.inject({ method: "POST", url: "/api/v1/auth/email-verification", headers: { cookie: cookieA } })).statusCode).toBe(401);
    expect(keys).toHaveLength(0);
    const broken = { multi: () => { throw new Error("redis down"); } } as unknown as Redis;
    const closed = await harness([principals, ["auth_request_email_verification", () => [{ result: "queued" }]]], broken);
    expect((await closed.app.inject({ method: "POST", url: "/api/v1/auth/email-verification", headers: { cookie: cookieA } })).statusCode).toBe(500);
    expect(closed.called("auth_request_email_verification")).toHaveLength(0);
  });
});
