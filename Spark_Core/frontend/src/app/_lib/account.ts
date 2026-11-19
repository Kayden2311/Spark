/** Client for the account routes (/api/v1/auth/...): email verification, password reset and change, sessions. */

import { ApiError, DEFAULT_FALLBACK_MESSAGES, NETWORK_ERROR_MESSAGE, SESSION_EXPIRED_EVENT, toApiError } from "./http";

export class AccountError extends ApiError {
  constructor(status: number, code: string, message: string, body: unknown, readonly retryAfter: number | null) {
    super(status, code, message, body);
    this.name = "AccountError";
  }
}

export interface AccountRequest {
  method?: "GET" | "POST" | "DELETE";
  /** Omit for bodiless requests: they must not carry a JSON content type, or the API answers 400. */
  body?: unknown;
  signal?: AbortSignal;
}

export async function accountApi<T = void>(path: string, { method = "POST", body, signal }: AccountRequest = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json, application/problem+json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(`/api/v1/auth${path}`, { method, credentials: "include", headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new AccountError(0, "network_error", NETWORK_ERROR_MESSAGE, null, null);
  }
  if (!response.ok) {
    const error = await toApiError(response, DEFAULT_FALLBACK_MESSAGES);
    if (response.status === 401 && typeof window !== "undefined") window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    const seconds = Number(response.headers.get("Retry-After"));
    throw new AccountError(error.status, error.code, error.message, error.body, Number.isFinite(seconds) && seconds > 0 ? seconds : null);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json().catch(() => undefined)) as T;
}

const TOKEN_PATTERN = /^[0-9a-f]{64}$/u;

export type FragmentToken = { kind: "none" } | { kind: "invalid" } | { kind: "token"; token: string };

/** Reads `#token=…` from the address bar and removes the fragment from the URL and history before anything else runs. */
export function takeFragmentToken(): FragmentToken {
  const hash = window.location.hash;
  if (!hash) return { kind: "none" };
  const token = new URLSearchParams(hash.slice(1)).get("token");
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  return token && TOKEN_PATTERN.test(token) ? { kind: "token", token } : { kind: "invalid" };
}

/** The emailed invitation token lives here between the link and the accept call (never in a URL or query string). */
export const INVITE_TOKEN_KEY = "spark:invite-token";

/** The stored invitation token if it looks like one, else null. Used to prove the inbox when signing up from an invitation. */
export function readInviteToken(): string | null {
  try {
    const stored = window.sessionStorage.getItem(INVITE_TOKEN_KEY);
    return stored && TOKEN_PATTERN.test(stored) ? stored : null;
  } catch {
    return null;
  }
}

export const EXPIRED_LINK = "This link has expired. Request a new one.";
export const USED_LINK = "This link was already used or isn't valid.";

/** The copy for a failed token submission: 410 is expired, anything else about the token is used or unknown. */
export function linkProblem(error: unknown): { kind: "expired" | "used"; message: string } | null {
  if (error instanceof ApiError && error.status === 410) return { kind: "expired", message: EXPIRED_LINK };
  if (error instanceof ApiError && error.status === 400 && error.code === "invalid_token") return { kind: "used", message: USED_LINK };
  return null;
}

/** "15 minutes" / "1 hour" / "a few minutes" from a Retry-After value in seconds. */
export function waitPhrase(seconds: number | null): string {
  if (!seconds) return "a few minutes";
  if (seconds >= 3600) {
    const hours = Math.ceil(seconds / 3600);
    return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  }
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

export const PASSWORD_MIN = 12;

/** The sign-up strength rule, plus the confirmation match. Returns the message to show, or null. */
export function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < PASSWORD_MIN) return `Password must be at least ${PASSWORD_MIN} characters.`;
  if (password !== confirm) return "The passwords do not match.";
  return null;
}
