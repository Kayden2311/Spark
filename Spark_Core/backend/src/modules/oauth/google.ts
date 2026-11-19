import {
  OAuthProviderError,
  isRecord,
  nonEmptyString,
  providerJson,
  type NormalizedProfile,
  type OAuthProvider,
  type ProviderHttpOptions,
} from "./base.js";

// Fixed endpoints: the values Google's OIDC discovery document publishes, so no discovery call is needed.
const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const ISSUER = "https://accounts.google.com";

export function createGoogleProvider(
  credentials: { clientId: string; clientSecret: string },
  options: ProviderHttpOptions = {},
): OAuthProvider {
  return {
    id: "google",
    name: "Google",
    authorizeUrl({ state, codeChallenge, redirectUri }) {
      const url = new URL(AUTHORIZE_URL);
      url.search = new URLSearchParams({
        response_type: "code",
        client_id: credentials.clientId,
        redirect_uri: redirectUri,
        scope: "openid email profile",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      }).toString();
      return url.toString();
    },
    async fetchProfile({ code, codeVerifier, redirectUri }): Promise<NormalizedProfile> {
      const token = await providerJson(options, "Google token", TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
          code,
          code_verifier: codeVerifier,
          grant_type: "authorization_code",
          redirect_uri: redirectUri,
        }).toString(),
      });
      const accessToken = isRecord(token) ? nonEmptyString(token.access_token) : null;
      if (!accessToken) throw new OAuthProviderError("Google token response is missing the access token");

      const info = await providerJson(options, "Google userinfo", USERINFO_URL, {
        headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
      });
      if (!isRecord(info)) throw new OAuthProviderError("Google userinfo response is malformed");
      const subject = nonEmptyString(info.sub);
      if (!subject) throw new OAuthProviderError("Google userinfo response is missing the subject");

      const email = nonEmptyString(info.email);
      const displayName = nonEmptyString(info.name) ?? (email ? email.split("@")[0] : null) ?? "Google user";
      return {
        provider: "google",
        issuer: ISSUER,
        subject,
        email,
        emailVerified: email !== null && info.email_verified === true,
        displayName: displayName || "Google user",
        avatarUrl: nonEmptyString(info.picture),
      };
    },
  };
}
