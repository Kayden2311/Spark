import { randomBytes } from "node:crypto";
import { OAuthProviderError, type NormalizedProfile, type OAuthProvider } from "./base.js";
import { codeChallengeS256 } from "./pkce.js";

const CODE_TTL_MS = 5 * 60_000;
export const MOCK_ISSUER = "http://mock.spark.local";

export interface MockSubmittedProfile {
  readonly subject: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly displayName: string;
}

interface IssuedCode {
  readonly profile: MockSubmittedProfile;
  readonly codeChallenge: string;
  readonly redirectUri: string;
  readonly expiresAt: number;
}

/**
 * Development and test provider; never registered in production (config refuses OAUTH_MOCK there).
 * Codes live in memory, expire after five minutes and can be redeemed once.
 */
export class MockOAuthProvider implements OAuthProvider {
  readonly id = "mock" as const;
  readonly name = "Mock";
  private readonly codes = new Map<string, IssuedCode>();
  private readonly now: () => number;

  constructor(
    private readonly config: { readonly apiBaseUrl: string },
    options: { readonly now?: () => number } = {},
  ) {
    this.now = options.now ?? Date.now;
  }

  authorizeUrl({ state, codeChallenge, redirectUri }: { state: string; codeChallenge: string; redirectUri: string }): string {
    const url = new URL(`${this.config.apiBaseUrl}/api/v1/auth/oauth/mock/authorize`);
    url.search = new URLSearchParams({ state, code_challenge: codeChallenge, redirect_uri: redirectUri }).toString();
    return url.toString();
  }

  /** Issues a single-use code for the profile submitted on the mock form, bound to the PKCE challenge and redirect URI. */
  issueCode(profile: MockSubmittedProfile, binding: { codeChallenge: string; redirectUri: string }): string {
    const now = this.now();
    for (const [code, issued] of this.codes) if (issued.expiresAt <= now) this.codes.delete(code);
    const code = randomBytes(24).toString("hex");
    this.codes.set(code, { profile, ...binding, expiresAt: now + CODE_TTL_MS });
    return code;
  }

  async fetchProfile({ code, codeVerifier, redirectUri }: { code: string; codeVerifier: string; redirectUri: string }): Promise<NormalizedProfile> {
    const issued = this.codes.get(code);
    // Burn first: a wrong verifier or redirect URI must not leave the code redeemable.
    this.codes.delete(code);
    if (!issued || issued.expiresAt <= this.now()) throw new OAuthProviderError("Mock code is invalid or expired");
    if (issued.redirectUri !== redirectUri || issued.codeChallenge !== codeChallengeS256(codeVerifier)) {
      throw new OAuthProviderError("Mock code verification failed");
    }
    return {
      provider: "mock",
      issuer: MOCK_ISSUER,
      subject: issued.profile.subject,
      email: issued.profile.email,
      emailVerified: issued.profile.emailVerified,
      displayName: issued.profile.displayName,
      avatarUrl: null,
    };
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** HTML of the mock sign-in form. Every interpolated value is escaped. */
export function renderMockAuthorizeForm(params: {
  action: string;
  state: string;
  codeChallenge: string;
  redirectUri: string;
}): string {
  const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Mock sign-in</title></head>
<body>
<h1>Mock identity provider</h1>
<form method="post" action="${escapeHtml(params.action)}">
${hidden("state", params.state)}
${hidden("code_challenge", params.codeChallenge)}
${hidden("redirect_uri", params.redirectUri)}
<label>Subject <input name="subject" required value="mock-user-1"></label>
<label>Email <input name="email" type="email"></label>
<label><input name="email_verified" type="checkbox" value="1"> Email verified</label>
<label>Display name <input name="display_name" required value="Mock User"></label>
<button type="submit">Sign in</button>
</form>
</body>
</html>
`;
}
