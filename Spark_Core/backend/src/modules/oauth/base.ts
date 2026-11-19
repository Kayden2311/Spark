/** Shared OAuth provider contract, error type and the timed JSON request helper. Re-exported by providers.ts. */

export type OAuthProviderId = "google" | "github" | "mock";

export interface NormalizedProfile {
  readonly provider: OAuthProviderId;
  readonly issuer: string;
  readonly subject: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly displayName: string;
  readonly avatarUrl: string | null;
}

export interface OAuthProvider {
  readonly id: OAuthProviderId;
  readonly name: string;
  authorizeUrl(params: { state: string; codeChallenge: string; redirectUri: string }): string;
  fetchProfile(params: { code: string; codeVerifier: string; redirectUri: string }): Promise<NormalizedProfile>;
}

export interface ProviderHttpOptions {
  readonly fetchImpl?: typeof fetch;
  /** Per-request timeout; defaults to 5 seconds. */
  readonly timeoutMs?: number;
}

export const PROVIDER_TIMEOUT_MS = 5000;

/**
 * Any failure while talking to a provider. Messages are fixed strings: they never carry access tokens,
 * authorization codes, client secrets or upstream response bodies.
 */
export class OAuthProviderError extends Error {
  readonly code = "provider_error" as const;

  constructor(message: string) {
    super(message);
    this.name = "OAuthProviderError";
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** One provider HTTP call with a timeout; resolves to the parsed JSON body of a 2xx response. */
export async function providerJson(
  options: ProviderHttpOptions,
  label: string,
  url: string,
  init: RequestInit,
): Promise<unknown> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const signal = AbortSignal.timeout(options.timeoutMs ?? PROVIDER_TIMEOUT_MS);
  let response: Response;
  let text: string;
  try {
    // Never follow redirects: the access token header must not travel to a host the provider did not name.
    response = await fetchImpl(url, { ...init, redirect: "error", signal });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new OAuthProviderError(`${label} responded with HTTP ${response.status}`);
    }
    text = await response.text();
  } catch (error) {
    if (error instanceof OAuthProviderError) throw error;
    throw new OAuthProviderError(signal.aborted ? `${label} request timed out` : `${label} request failed`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new OAuthProviderError(`${label} returned malformed JSON`);
  }
}
