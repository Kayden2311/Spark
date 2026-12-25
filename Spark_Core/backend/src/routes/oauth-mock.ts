import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import type { AuthConfig } from "../config.js";
import { renderMockAuthorizeForm, type MockOAuthProvider } from "../modules/oauth/mock.js";
import { oauthRedirectUri } from "../modules/oauth/providers.js";
import { OAUTH_MOCK_AUTHORIZE_PATH } from "./oauth-routes-table.js";
import { cleanEmail } from "./oauth.js";
import { problem } from "./responses.js";

export interface MockRoutesOptions {
  readonly config: AuthConfig;
  readonly provider: MockOAuthProvider;
}

const STATE = /^[0-9a-f]{64}$/u;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/u;

type FormFields = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * Development-only sign-in form of the mock provider. Registered only when OAUTH_MOCK is on (never in production).
 * The only redirect target is the configured mock callback URL, so the form cannot be used as an open redirect.
 */
export function registerMockOAuthRoutes(app: FastifyInstance, options: MockRoutesOptions): void {
  const { config, provider } = options;
  const redirectUri = oauthRedirectUri(config, "mock");
  // The form is served from the API origin and its redirect chain ends on the web app, so the API's own CSP
  // (form-action 'self') would block the final hop.
  const csp = `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${new URL(config.appBaseUrl).origin}`;

  const invalid = (request: FastifyRequest, reply: FastifyReply) =>
    problem(request, reply, 400, "Bad Request", "invalid_request", "The mock sign-in request is not valid.");
  const flowFields = (fields: FormFields) => {
    const state = text(fields.state);
    const codeChallenge = text(fields.code_challenge);
    return STATE.test(state) && CHALLENGE.test(codeChallenge) && text(fields.redirect_uri) === redirectUri ? { state, codeChallenge } : null;
  };

  // Registered in their own scope so the urlencoded parser exists only for the mock form.
  void app.register(async (scope) => {
    scope.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_request, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(String(body))));
    });

    // GET /api/v1/auth/oauth/mock/authorize
    scope.get(OAUTH_MOCK_AUTHORIZE_PATH, async (request: FastifyRequest<{ Querystring: FormFields }>, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const flow = flowFields(request.query);
      if (!flow) return invalid(request, reply);
      return reply
        .header("Content-Security-Policy", csp)
        .type("text/html; charset=utf-8")
        .send(renderMockAuthorizeForm({ action: OAUTH_MOCK_AUTHORIZE_PATH, state: flow.state, codeChallenge: flow.codeChallenge, redirectUri }));
    });

    // POST /api/v1/auth/oauth/mock/authorize
    scope.post(OAUTH_MOCK_AUTHORIZE_PATH, async (request: FastifyRequest<{ Body: FormFields | undefined }>, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const fields = request.body ?? {};
      const flow = flowFields(fields);
      const subject = text(fields.subject).trim();
      const displayName = text(fields.display_name).trim();
      const rawEmail = text(fields.email).trim();
      const email = rawEmail === "" ? null : cleanEmail(rawEmail);
      if (!flow || !subject || subject.length > 255 || !displayName || displayName.length > 100 || (rawEmail !== "" && email === null)) {
        return invalid(request, reply);
      }
      const code = provider.issueCode(
        { subject, email, emailVerified: email !== null && text(fields.email_verified) === "1", displayName },
        { codeChallenge: flow.codeChallenge, redirectUri },
      );
      const target = new URL(redirectUri);
      target.search = new URLSearchParams({ code, state: flow.state }).toString();
      return reply.code(302).header("Location", target.toString()).send();
    });
  });
}
