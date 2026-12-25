import type { AuthConfig } from "../../config.js";
import { createGithubProvider } from "./github.js";
import { createGoogleProvider } from "./google.js";
import { MockOAuthProvider } from "./mock.js";
import type { OAuthProvider, OAuthProviderId, ProviderHttpOptions } from "./base.js";

export { OAuthProviderError } from "./base.js";
export type { NormalizedProfile, OAuthProvider, OAuthProviderId, ProviderHttpOptions } from "./base.js";

export type OAuthProvidersConfig = Pick<
  AuthConfig,
  "apiBaseUrl" | "oauthMock" | "googleClientId" | "googleClientSecret" | "githubClientId" | "githubClientSecret"
>;

/** The callback URL registered with each provider. */
export function oauthRedirectUri(config: Pick<AuthConfig, "apiBaseUrl">, provider: OAuthProviderId): string {
  return `${config.apiBaseUrl}/api/v1/auth/oauth/${provider}/callback`;
}

/** Registry of the providers that are configured: Google and GitHub need both id and secret; mock needs OAUTH_MOCK. */
export function buildOAuthProviders(
  config: OAuthProvidersConfig,
  options: ProviderHttpOptions = {},
): Map<OAuthProviderId, OAuthProvider> {
  const providers = new Map<OAuthProviderId, OAuthProvider>();
  if (config.googleClientId && config.googleClientSecret) {
    providers.set("google", createGoogleProvider({ clientId: config.googleClientId, clientSecret: config.googleClientSecret }, options));
  }
  if (config.githubClientId && config.githubClientSecret) {
    providers.set("github", createGithubProvider({ clientId: config.githubClientId, clientSecret: config.githubClientSecret }, options));
  }
  // Second guard: config already refuses OAUTH_MOCK in production; this keeps the mock out even if it is bypassed.
  if (config.oauthMock && process.env.NODE_ENV !== "production") providers.set("mock", new MockOAuthProvider(config));
  return providers;
}
