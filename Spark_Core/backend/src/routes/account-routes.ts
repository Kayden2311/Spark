import type { FastifyRequest } from "fastify";

import { readSessionTokenHash } from "../infrastructure/database/session.js";

// Public account-security routes: served by the auth process, forwarded unchanged by the API.
// One table drives both processes so the paths and rate limits cannot drift apart.
export const ACCOUNT_BASE = "/api/v1/auth";
export const EMAIL_VERIFICATION_PATH = `${ACCOUNT_BASE}/email-verification`;
export const EMAIL_VERIFICATION_CONFIRM_PATH = `${ACCOUNT_BASE}/email-verification/confirm`;
export const EMAIL_VERIFICATION_INVITATION_PATH = `${ACCOUNT_BASE}/email-verification/invitation`;
export const PASSWORD_FORGOT_PATH = `${ACCOUNT_BASE}/password/forgot`;
export const PASSWORD_RESET_PATH = `${ACCOUNT_BASE}/password/reset`;
export const PASSWORD_CHANGE_PATH = `${ACCOUNT_BASE}/password/change`;
export const SESSIONS_PATH = `${ACCOUNT_BASE}/sessions`;
export const SESSION_BY_ID_PATH = `${ACCOUNT_BASE}/sessions/:id`;
export const SESSIONS_REVOKE_OTHERS_PATH = `${ACCOUNT_BASE}/sessions/revoke-others`;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** Per-session bucket for signed-in routes (the address when there is no session cookie). */
export function sessionRateKey(request: Pick<FastifyRequest, "headers" | "ip">): string {
  const hash = readSessionTokenHash(request.headers.cookie);
  return hash ? hash.toString("hex") : request.ip;
}

export interface AccountRateLimit {
  readonly max: number;
  readonly timeWindow: number;
  readonly keyGenerator?: (request: FastifyRequest) => string;
}

export interface AccountRoute {
  readonly method: "GET" | "POST" | "DELETE";
  readonly url: string;
  /** Omitted: only the global per-address limiter applies. */
  readonly rateLimit?: AccountRateLimit;
}

export const ACCOUNT_ROUTES: readonly AccountRoute[] = [
  { method: "POST", url: EMAIL_VERIFICATION_PATH, rateLimit: { max: 3, timeWindow: HOUR, keyGenerator: sessionRateKey } },
  { method: "POST", url: EMAIL_VERIFICATION_CONFIRM_PATH, rateLimit: { max: 10, timeWindow: 10 * MINUTE } },
  { method: "POST", url: EMAIL_VERIFICATION_INVITATION_PATH, rateLimit: { max: 10, timeWindow: 10 * MINUTE } },
  { method: "POST", url: PASSWORD_FORGOT_PATH, rateLimit: { max: 5, timeWindow: HOUR } },
  { method: "POST", url: PASSWORD_RESET_PATH, rateLimit: { max: 10, timeWindow: 10 * MINUTE } },
  { method: "POST", url: PASSWORD_CHANGE_PATH, rateLimit: { max: 5, timeWindow: 10 * MINUTE, keyGenerator: sessionRateKey } },
  { method: "GET", url: SESSIONS_PATH },
  { method: "DELETE", url: SESSION_BY_ID_PATH, rateLimit: { max: 30, timeWindow: MINUTE } },
  { method: "POST", url: SESSIONS_REVOKE_OTHERS_PATH, rateLimit: { max: 30, timeWindow: MINUTE } },
];

/** Second forgot-password bucket, per normalized email, enforced in the auth process (the key is hashed). */
export const FORGOT_EMAIL_LIMIT = { max: 3, windowSeconds: 60 * 60 } as const;

/** Per-user buckets (Redis, keyed on the user id so all of a user's sessions share them) beside the per-session plugin limits. */
export const RESEND_USER_LIMIT = { max: 3, windowSeconds: 60 * 60 } as const;
export const CHANGE_PASSWORD_USER_LIMIT = { max: 5, windowSeconds: 10 * 60 } as const;
