import {
  OAuthProviderError,
  isRecord,
  nonEmptyString,
  providerJson,
  type NormalizedProfile,
  type OAuthProvider,
  type ProviderHttpOptions,
} from "./base.js";

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const USER_URL = "https://api.github.com/user";
const EMAILS_URL = "https://api.github.com/user/emails";
const ISSUER = "https://github.com";

export function createGithubProvider(
  credentials: { clientId: string; clientSecret: string },
  options: ProviderHttpOptions = {},
): OAuthProvider {
  return {
    id: "github",
    name: "GitHub",
    authorizeUrl({ state, codeChallenge, redirectUri }) {
      const url = new URL(AUTHORIZE_URL);
      url.search = new URLSearchParams({
        client_id: credentials.clientId,
        redirect_uri: redirectUri,
        scope: "read:user user:email",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      }).toString();
      return url.toString();
    },
    async fetchProfile({ code, codeVerifier, redirectUri }): Promise<NormalizedProfile> {
      const token = await providerJson(options, "GitHub token", TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
          code,
          code_verifier: codeVerifier,
          redirect_uri: redirectUri,
        }).toString(),
      });
      // GitHub reports a bad code with HTTP 200 and an `error` field.
      if (!isRecord(token) || token.error !== undefined) throw new OAuthProviderError("GitHub token exchange was rejected");
      const accessToken = nonEmptyString(token.access_token);
      if (!accessToken) throw new OAuthProviderError("GitHub token response is missing the access token");

      const headers = {
        authorization: `Bearer ${accessToken}`,
        accept: "application/vnd.github+json",
        "user-agent": "spark-auth",
      };
      const user = await providerJson(options, "GitHub user", USER_URL, { headers });
      if (!isRecord(user)) throw new OAuthProviderError("GitHub user response is malformed");
      const id = user.id;
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
        throw new OAuthProviderError("GitHub user response is missing a valid id");
      }

      const emails = await providerJson(options, "GitHub emails", EMAILS_URL, { headers });
      if (!Array.isArray(emails)) throw new OAuthProviderError("GitHub emails response is malformed");
      const primary = emails.find(
        (entry): entry is Record<string, unknown> => isRecord(entry) && entry.primary === true && entry.verified === true,
      );
      const email = primary ? nonEmptyString(primary.email) : null;

      return {
        provider: "github",
        issuer: ISSUER,
        subject: String(id),
        email,
        emailVerified: email !== null,
        displayName: nonEmptyString(user.name) ?? nonEmptyString(user.login) ?? "GitHub user",
        avatarUrl: nonEmptyString(user.avatar_url),
      };
    },
  };
}
