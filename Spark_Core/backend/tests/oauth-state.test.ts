import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Redis } from "ioredis";
import { codeChallengeS256, createCodeVerifier } from "../src/modules/oauth/pkce.js";
import {
  consumeOAuthState,
  consumePendingSignup,
  createOAuthState,
  createPendingSignup,
  readPendingSignup,
  safeReturnTo,
  type OAuthStateData,
} from "../src/modules/oauth/state.js";
import type { NormalizedProfile } from "../src/modules/oauth/providers.js";

/** Minimal in-memory Redis exposing only the commands the OAuth stores use, with a controllable clock. */
function fakeRedis() {
  let now = 0;
  const data = new Map<string, { value: string; expiresAt: number }>();
  const live = (key: string) => {
    const entry = data.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      data.delete(key);
      return null;
    }
    return entry;
  };
  const calls = { set: 0, get: 0, getdel: 0 };
  const redis = {
    set: vi.fn(async (key: string, value: string, mode: string, ttl: number) => {
      calls.set += 1;
      expect(mode).toBe("EX");
      data.set(key, { value, expiresAt: now + ttl * 1000 });
      return "OK";
    }),
    get: vi.fn(async (key: string) => {
      calls.get += 1;
      return live(key)?.value ?? null;
    }),
    getdel: vi.fn(async (key: string) => {
      calls.getdel += 1;
      const entry = live(key);
      data.delete(key);
      return entry?.value ?? null;
    }),
  };
  return {
    redis: redis as unknown as Redis,
    mock: redis,
    data,
    calls,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const stateData: OAuthStateData = {
  provider: "google",
  codeVerifier: "verifier",
  intent: "signin",
  returnTo: "/workspace",
};

describe("PKCE", () => {
  it("matches the RFC 7636 Appendix B vector", () => {
    expect(codeChallengeS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("creates a 43 character base64url verifier", () => {
    const verifier = createCodeVerifier();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(createCodeVerifier()).not.toBe(verifier);
  });
});

describe("OAuth state store", () => {
  it("issues 64 hex state and its SHA-256 cookie value, keyed by the hash", async () => {
    const fake = fakeRedis();
    const { state, cookieValue } = await createOAuthState(fake.redis, stateData);
    expect(state).toMatch(/^[0-9a-f]{64}$/u);
    expect(cookieValue).toBe(createHash("sha256").update(state).digest("hex"));
    const keys = [...fake.data.keys()];
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toContain(state);
    expect(keys[0]).toContain(cookieValue);
    expect(fake.mock.set).toHaveBeenCalledWith(keys[0], expect.any(String), "EX", 600);
  });

  it("is single use", async () => {
    const fake = fakeRedis();
    const { state, cookieValue } = await createOAuthState(fake.redis, { ...stateData, intent: "link", linkSessionHash: "abc" });
    expect(await consumeOAuthState(fake.redis, state, cookieValue)).toEqual({ ...stateData, intent: "link", linkSessionHash: "abc" });
    expect(await consumeOAuthState(fake.redis, state, cookieValue)).toBeNull();
  });

  it("rejects a mismatched cookie and still burns the state", async () => {
    const fake = fakeRedis();
    const { state, cookieValue } = await createOAuthState(fake.redis, stateData);
    const other = createHash("sha256").update("other").digest("hex");
    expect(await consumeOAuthState(fake.redis, state, other)).toBeNull();
    expect(await consumeOAuthState(fake.redis, state, cookieValue)).toBeNull();
    expect(fake.data.size).toBe(0);
  });

  it("rejects a missing or malformed cookie", async () => {
    const fake = fakeRedis();
    const { state } = await createOAuthState(fake.redis, stateData);
    expect(await consumeOAuthState(fake.redis, state, "")).toBeNull();
    expect(await consumeOAuthState(fake.redis, state, "short")).toBeNull();
  });

  it("expires after ten minutes", async () => {
    const fake = fakeRedis();
    const { state, cookieValue } = await createOAuthState(fake.redis, stateData);
    fake.advance(600_001);
    expect(await consumeOAuthState(fake.redis, state, cookieValue)).toBeNull();
  });

  it("rejects malformed state without touching Redis", async () => {
    const fake = fakeRedis();
    for (const bad of ["", "abc", "A".repeat(64), "g".repeat(64), "a".repeat(63), "a".repeat(65), "../x"]) {
      expect(await consumeOAuthState(fake.redis, bad, "a".repeat(64))).toBeNull();
    }
    expect(fake.calls.getdel).toBe(0);
    expect(fake.calls.get).toBe(0);
  });

  it("returns null when the stored value is corrupt", async () => {
    const fake = fakeRedis();
    const { state, cookieValue } = await createOAuthState(fake.redis, stateData);
    for (const key of fake.data.keys()) fake.data.set(key, { value: "not json", expiresAt: Infinity });
    expect(await consumeOAuthState(fake.redis, state, cookieValue)).toBeNull();
  });
});

describe("pending signup store", () => {
  const profile: NormalizedProfile = {
    provider: "github",
    issuer: "https://github.com",
    subject: "42",
    email: null,
    emailVerified: false,
    displayName: "Octo",
    avatarUrl: null,
  };

  it("creates, reads without deleting, then consumes once", async () => {
    const fake = fakeRedis();
    const token = await createPendingSignup(fake.redis, profile);
    expect(token).toMatch(/^[0-9a-f]{64}$/u);
    expect([...fake.data.keys()].every((key) => !key.includes(token))).toBe(true);
    expect(await readPendingSignup(fake.redis, token)).toEqual(profile);
    expect(await readPendingSignup(fake.redis, token)).toEqual(profile);
    expect(await consumePendingSignup(fake.redis, token)).toEqual(profile);
    expect(await consumePendingSignup(fake.redis, token)).toBeNull();
    expect(await readPendingSignup(fake.redis, token)).toBeNull();
  });

  it("expires after ten minutes", async () => {
    const fake = fakeRedis();
    const token = await createPendingSignup(fake.redis, profile);
    expect(fake.mock.set).toHaveBeenCalledWith(expect.any(String), expect.any(String), "EX", 600);
    fake.advance(600_001);
    expect(await readPendingSignup(fake.redis, token)).toBeNull();
  });

  it("validates the token shape before touching Redis", async () => {
    const fake = fakeRedis();
    expect(await readPendingSignup(fake.redis, "nope")).toBeNull();
    expect(await consumePendingSignup(fake.redis, "X".repeat(64))).toBeNull();
    expect(fake.calls.get + fake.calls.getdel).toBe(0);
  });
});

describe("safeReturnTo", () => {
  it("keeps same-origin paths", () => {
    expect(safeReturnTo("/x")).toBe("/x");
    expect(safeReturnTo("/x?y=1")).toBe("/x?y=1");
    expect(safeReturnTo("/settings#security")).toBe("/settings#security");
  });

  it("falls back to /workspace for anything else", () => {
    for (const bad of ["//evil.com", "/\\evil", "https://evil.com", "javascript:alert(1)", "", "x", "/a\nb", "/a\u0000b", "/.//evil.com", "/a\\b", 5, null, undefined, {}]) {
      expect(safeReturnTo(bad)).toBe("/workspace");
    }
  });
});
