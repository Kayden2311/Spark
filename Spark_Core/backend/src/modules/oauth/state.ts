import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Redis } from "ioredis";
import type { NormalizedProfile, OAuthProviderId } from "./base.js";

const TTL_SECONDS = 600;
const HEX64 = /^[0-9a-f]{64}$/u;
const DEFAULT_RETURN_TO = "/workspace";

export interface OAuthStateData {
  readonly provider: OAuthProviderId;
  readonly codeVerifier: string;
  readonly intent: "signin" | "link";
  readonly returnTo: string;
  readonly linkSessionHash?: string;
}

/** The only Redis commands these stores use, so tests can inject a small fake. */
type OAuthRedis = Pick<Redis, "set" | "get" | "getdel" | "del" | "multi">;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function parseJson(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

const stateKey = (hash: string) => `oauth:state:${hash}`;
const signupKey = (hash: string) => `oauth:signup:${hash}`;
const signupAttemptsKey = (hash: string) => `oauth:signup-attempts:${hash}`;

function isStateData(value: unknown): value is OAuthStateData {
  if (typeof value !== "object" || value === null) return false;
  const data = value as Record<string, unknown>;
  return (
    (data.provider === "google" || data.provider === "github" || data.provider === "mock") &&
    typeof data.codeVerifier === "string" &&
    (data.intent === "signin" || data.intent === "link") &&
    typeof data.returnTo === "string" &&
    (data.linkSessionHash === undefined || typeof data.linkSessionHash === "string") &&
    (data.intent !== "link" || (typeof data.linkSessionHash === "string" && data.linkSessionHash !== ""))
  );
}

function isProfile(value: unknown): value is NormalizedProfile {
  if (typeof value !== "object" || value === null) return false;
  const data = value as Record<string, unknown>;
  return (
    (data.provider === "google" || data.provider === "github" || data.provider === "mock") &&
    typeof data.issuer === "string" &&
    typeof data.subject === "string" &&
    (data.email === null || typeof data.email === "string") &&
    typeof data.emailVerified === "boolean" &&
    typeof data.displayName === "string" &&
    (data.avatarUrl === null || typeof data.avatarUrl === "string")
  );
}

/** Stores the flow data for ten minutes. `state` goes to the provider; `cookieValue` (its SHA-256) goes into the browser cookie. */
export async function createOAuthState(
  redis: OAuthRedis,
  data: OAuthStateData,
): Promise<{ state: string; cookieValue: string }> {
  const state = randomBytes(32).toString("hex");
  const cookieValue = sha256Hex(state);
  await redis.set(stateKey(cookieValue), JSON.stringify({ ...data, returnTo: safeReturnTo(data.returnTo) }), "EX", TTL_SECONDS);
  return { state, cookieValue };
}

/** Burns a state without checking anything (for flows that fail before the cookie matters). */
export async function discardOAuthState(redis: OAuthRedis, state: string): Promise<void> {
  if (HEX64.test(state)) await redis.getdel(stateKey(sha256Hex(state)));
}

/**
 * Atomically takes the state (single use) and checks the browser cookie in constant time. The provider in the
 * callback path must equal the one the flow started with; any mismatch yields null (the state is burned anyway).
 */
export async function consumeOAuthState(
  redis: OAuthRedis,
  state: string,
  cookieValue: string,
  expectedProvider: OAuthProviderId,
): Promise<OAuthStateData | null> {
  if (!HEX64.test(state)) return null;
  const hash = sha256Hex(state);
  // Taken before the cookie check, so a mismatching attempt also burns the state.
  const data = parseJson(await redis.getdel(stateKey(hash)));
  if (!isStateData(data)) return null;
  if (!HEX64.test(cookieValue) || !timingSafeEqual(Buffer.from(hash), Buffer.from(cookieValue))) return null;
  return data.provider === expectedProvider ? data : null;
}

/** Keeps a verified-provider profile while the person confirms signup (ten minutes). Returns the cookie token. */
export async function createPendingSignup(redis: OAuthRedis, profile: NormalizedProfile): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await redis.set(signupKey(sha256Hex(token)), JSON.stringify(profile), "EX", TTL_SECONDS);
  return token;
}

export async function readPendingSignup(redis: OAuthRedis, token: string): Promise<NormalizedProfile | null> {
  if (!HEX64.test(token)) return null;
  const profile = parseJson(await redis.get(signupKey(sha256Hex(token))));
  return isProfile(profile) ? profile : null;
}

/**
 * Counts one typed-email attempt against a pending signup (sibling key, same ten-minute TTL) and returns the number
 * so far. Increment and TTL happen in one transaction, so the counter cannot outlive its TTL; callers count before
 * they act, so parallel requests cannot exceed the cap.
 */
export async function recordSignupAttempt(redis: OAuthRedis, token: string): Promise<number> {
  const key = signupAttemptsKey(sha256Hex(token));
  const results = await redis.multi().incr(key).expire(key, TTL_SECONDS, "NX").exec();
  const count = results?.[0]?.[1];
  if (typeof count !== "number") throw new Error("Could not count the signup attempt");
  return count;
}

export async function consumePendingSignup(redis: OAuthRedis, token: string): Promise<NormalizedProfile | null> {
  if (!HEX64.test(token)) return null;
  const hash = sha256Hex(token);
  const profile = parseJson(await redis.getdel(signupKey(hash)));
  await redis.del(signupAttemptsKey(hash));
  return isProfile(profile) ? profile : null;
}

/** Returns `raw` only when it is a path on this site (no scheme, host, backslash or control character); else `/workspace`. */
export function safeReturnTo(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return DEFAULT_RETURN_TO;
  if (!isLocalPath(raw) || /[\u0000-\u001f\u007f\\]/u.test(raw)) return DEFAULT_RETURN_TO;
  try {
    const base = "https://spark.invalid";
    const url = new URL(raw, base);
    const path = `${url.pathname}${url.search}${url.hash}`;
    // Dot segments such as "/.//evil.com" normalize to "//evil.com", which a browser treats as another host.
    return url.origin === base && isLocalPath(path) ? path : DEFAULT_RETURN_TO;
  } catch {
    return DEFAULT_RETURN_TO;
  }
}

function isLocalPath(path: string): boolean {
  return path.startsWith("/") && !path.startsWith("//");
}
