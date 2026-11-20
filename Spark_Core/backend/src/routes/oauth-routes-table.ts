import { sessionRateKey, type AccountRoute } from "./account-routes.js";

// OAuth routes run in the auth process; the API forwards them unchanged. One table drives both processes so the
// paths, rate limits and cookie names cannot drift apart.
export const OAUTH_BASE = "/api/v1/auth/oauth";
export const OAUTH_PROVIDERS_PATH = `${OAUTH_BASE}/providers`;
export const OAUTH_START_PATH = `${OAUTH_BASE}/:provider/start`;
export const OAUTH_CALLBACK_PATH = `${OAUTH_BASE}/:provider/callback`;
export const OAUTH_SIGNUP_PATH = `${OAUTH_BASE}/signup`;
export const OAUTH_MOCK_AUTHORIZE_PATH = `${OAUTH_BASE}/mock/authorize`;
export const IDENTITIES_PATH = "/api/v1/auth/identities";
export const IDENTITY_BY_PROVIDER_PATH = `${IDENTITIES_PATH}/:provider`;

/** Cookie holding the SHA-256 of the state while the browser is at the provider. */
export const OAUTH_STATE_COOKIE = "spark_oauth";
/** Cookie holding the pending-signup token between the callback and the confirm step. */
export const OAUTH_SIGNUP_COOKIE = "spark_oauth_signup";
export const OAUTH_COOKIE_MAX_AGE_SECONDS = 600;

const MINUTE = 60 * 1000;

export interface OAuthRoute extends AccountRoute {
  /** The API also forwards the two OAuth cookies on this route. */
  readonly oauthCookies?: boolean;
  /** Body is an HTML form (urlencoded) forwarded as-is. */
  readonly form?: boolean;
  /** Registered only outside production (and, in the auth process, only with OAUTH_MOCK). */
  readonly mockOnly?: boolean;
}

export const OAUTH_ROUTES: readonly OAuthRoute[] = [
  { method: "GET", url: OAUTH_PROVIDERS_PATH },
  { method: "GET", url: OAUTH_START_PATH, oauthCookies: true, rateLimit: { max: 20, timeWindow: 10 * MINUTE } },
  { method: "GET", url: OAUTH_CALLBACK_PATH, oauthCookies: true, rateLimit: { max: 30, timeWindow: 10 * MINUTE } },
  { method: "GET", url: OAUTH_SIGNUP_PATH, oauthCookies: true },
  { method: "POST", url: OAUTH_SIGNUP_PATH, oauthCookies: true, rateLimit: { max: 10, timeWindow: 10 * MINUTE } },
  { method: "GET", url: IDENTITIES_PATH },
  { method: "DELETE", url: IDENTITY_BY_PROVIDER_PATH, rateLimit: { max: 30, timeWindow: MINUTE, keyGenerator: sessionRateKey } },
  { method: "GET", url: OAUTH_MOCK_AUTHORIZE_PATH, mockOnly: true },
  { method: "POST", url: OAUTH_MOCK_AUTHORIZE_PATH, mockOnly: true, form: true },
];

export function oauthRouteConfig(method: string, url: string): { rateLimit?: NonNullable<OAuthRoute["rateLimit"]> } {
  const route = OAUTH_ROUTES.find((candidate) => candidate.url === url && candidate.method === method);
  if (!route) throw new Error(`Unknown OAuth route ${method} ${url}`);
  return route.rateLimit ? { rateLimit: route.rateLimit } : {};
}

/** Start and callback are browser navigations: a refusal must land on the login page, not on a JSON problem page. */
export function isOAuthRedirectRoute(method: string, routeUrl: string | undefined): boolean {
  return (method === "GET" || method === "HEAD") && (routeUrl === OAUTH_START_PATH || routeUrl === OAUTH_CALLBACK_PATH);
}

/** Request URL for logs: the query of OAuth routes carries the provider's code and the state, so it is dropped. */
export function redactOAuthUrl(url: string): string {
  const queryAt = url.indexOf("?");
  if (queryAt === -1) return url;
  const path = url.slice(0, queryAt);
  return path.startsWith(`${OAUTH_BASE}/`) ? `${path}?[redacted]` : url;
}
