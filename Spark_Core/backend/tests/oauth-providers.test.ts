import { describe, expect, it, vi } from "vitest";
import {
  OAuthProviderError,
  buildOAuthProviders,
  oauthRedirectUri,
  type OAuthProvider,
} from "../src/modules/oauth/providers.js";
import { createGoogleProvider } from "../src/modules/oauth/google.js";
import { createGithubProvider } from "../src/modules/oauth/github.js";
import { MockOAuthProvider, renderMockAuthorizeForm } from "../src/modules/oauth/mock.js";
import { codeChallengeS256 } from "../src/modules/oauth/pkce.js";

const redirectUri = "https://api.spark.test/api/v1/auth/oauth/google/callback";
const SECRET = "super-secret-client-value";
const TOKEN = "tok-access-12345";

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
function fetchStub(handler: Handler) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function failure(promise: Promise<unknown>): Promise<OAuthProviderError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(OAuthProviderError);
    return error as OAuthProviderError;
  }
  throw new Error("expected OAuthProviderError");
}

function google(handler: Handler, timeoutMs?: number) {
  const stub = fetchStub(handler);
  const provider = createGoogleProvider({ clientId: "gid", clientSecret: SECRET }, { fetchImpl: stub.fetchImpl, timeoutMs });
  return { provider, ...stub };
}
function github(handler: Handler, timeoutMs?: number) {
  const stub = fetchStub(handler);
  const provider = createGithubProvider({ clientId: "hid", clientSecret: SECRET }, { fetchImpl: stub.fetchImpl, timeoutMs });
  return { provider, ...stub };
}
const fetchArgs = { code: "the-code", codeVerifier: "the-verifier", redirectUri };

describe("Google provider", () => {
  it("builds the authorize URL with PKCE", () => {
    const { provider } = google(() => json({}));
    const url = new URL(provider.authorizeUrl({ state: "st", codeChallenge: "ch", redirectUri }));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "gid",
      redirect_uri: redirectUri,
      scope: "openid email profile",
      state: "st",
      code_challenge: "ch",
      code_challenge_method: "S256",
    });
  });

  it("exchanges the code and normalizes the profile", async () => {
    const { provider, calls } = google((url) =>
      url === "https://oauth2.googleapis.com/token"
        ? json({ access_token: TOKEN })
        : json({ sub: "123", email: "a@b.co", email_verified: true, name: "Ada", picture: "https://img/a.png" }),
    );
    expect(await provider.fetchProfile(fetchArgs)).toEqual({
      provider: "google",
      issuer: "https://accounts.google.com",
      subject: "123",
      email: "a@b.co",
      emailVerified: true,
      displayName: "Ada",
      avatarUrl: "https://img/a.png",
    });
    const body = new URLSearchParams(String(calls[0]?.init.body));
    expect(Object.fromEntries(body)).toEqual({
      client_id: "gid",
      client_secret: SECRET,
      code: "the-code",
      code_verifier: "the-verifier",
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    });
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[1]?.url).toBe("https://openidconnect.googleapis.com/v1/userinfo");
    expect(new Headers(calls[1]?.init.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("treats anything but boolean true as unverified", async () => {
    for (const flag of [false, "true", 1, undefined]) {
      const { provider } = google((url) =>
        url.includes("token") ? json({ access_token: TOKEN }) : json({ sub: "1", email: "a@b.co", email_verified: flag }),
      );
      expect((await provider.fetchProfile(fetchArgs)).emailVerified).toBe(false);
    }
  });

  it("falls back for display name and avatar", async () => {
    const withEmail = google((url) => (url.includes("token") ? json({ access_token: TOKEN }) : json({ sub: "1", email: "ada@b.co", email_verified: true })));
    expect(await withEmail.provider.fetchProfile(fetchArgs)).toMatchObject({ displayName: "ada", avatarUrl: null });
    const bare = google((url) => (url.includes("token") ? json({ access_token: TOKEN }) : json({ sub: "1" })));
    expect(await bare.provider.fetchProfile(fetchArgs)).toMatchObject({ displayName: "Google user", email: null, emailVerified: false });
  });

  it("fails on non-2xx, bad JSON, missing fields and network errors without leaking secrets", async () => {
    const cases: Handler[] = [
      () => json({ error: "invalid_grant", detail: TOKEN }, 400),
      () => new Response("not json", { status: 200 }),
      () => json({}),
      (url) => (url.includes("token") ? json({ access_token: TOKEN }) : json({ email: "a@b.co" })),
      (url) => (url.includes("token") ? json({ access_token: TOKEN }) : json({ sub: "", email: "a@b.co" })),
      (url) => (url.includes("token") ? json({ access_token: TOKEN }) : json({}, 500)),
      () => {
        throw new TypeError(`connect failed ${SECRET} ${TOKEN}`);
      },
    ];
    for (const handler of cases) {
      const error = await failure(google(handler).provider.fetchProfile(fetchArgs));
      expect(error.code).toBe("provider_error");
      expect(error.message).not.toContain(TOKEN);
      expect(error.message).not.toContain(SECRET);
      expect(error.message).not.toContain("the-code");
    }
  });

  it("times out", async () => {
    const hang: Handler = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const error = await failure(google(hang, 20).provider.fetchProfile(fetchArgs));
    expect(error.message).toMatch(/timed out/u);
  });
});

describe("GitHub provider", () => {
  const ghRedirect = "https://api.spark.test/api/v1/auth/oauth/github/callback";
  const route =
    (user: unknown, emails: unknown, token: unknown = { access_token: TOKEN }): Handler =>
    (url) => {
      if (url === "https://github.com/login/oauth/access_token") return json(token);
      if (url === "https://api.github.com/user") return json(user);
      if (url === "https://api.github.com/user/emails") return json(emails);
      return json({}, 404);
    };

  it("builds the authorize URL with PKCE", () => {
    const { provider } = github(() => json({}));
    const url = new URL(provider.authorizeUrl({ state: "st", codeChallenge: "ch", redirectUri: ghRedirect }));
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "hid",
      redirect_uri: ghRedirect,
      scope: "read:user user:email",
      state: "st",
      code_challenge: "ch",
      code_challenge_method: "S256",
    });
  });

  it("selects the primary verified email and sends the right headers", async () => {
    const { provider, calls } = github(
      route(
        { id: 4242, login: "octo", name: "Octo Cat", avatar_url: "https://av/o.png" },
        [
          { email: "old@x.io", primary: false, verified: true },
          { email: "main@x.io", primary: true, verified: true },
          { email: "other@x.io", primary: false, verified: false },
        ],
      ),
    );
    expect(await provider.fetchProfile({ ...fetchArgs, redirectUri: ghRedirect })).toEqual({
      provider: "github",
      issuer: "https://github.com",
      subject: "4242",
      email: "main@x.io",
      emailVerified: true,
      displayName: "Octo Cat",
      avatarUrl: "https://av/o.png",
    });
    const tokenCall = calls[0]!;
    expect(new Headers(tokenCall.init.headers).get("accept")).toBe("application/json");
    expect(Object.fromEntries(new URLSearchParams(String(tokenCall.init.body)))).toMatchObject({
      client_id: "hid",
      client_secret: SECRET,
      code: "the-code",
      code_verifier: "the-verifier",
      redirect_uri: ghRedirect,
    });
    for (const call of calls.slice(1)) {
      const headers = new Headers(call.init.headers);
      expect(headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
      expect(headers.get("accept")).toBe("application/vnd.github+json");
      expect(headers.get("user-agent")).toBeTruthy();
    }
  });

  it("reports no email when the primary one is unverified, absent, or the list is empty", async () => {
    const user = { id: 1, login: "octo" };
    for (const emails of [[{ email: "p@x.io", primary: true, verified: false }, { email: "v@x.io", primary: false, verified: true }], [], [{ email: "p@x.io", primary: true, verified: "true" }]]) {
      const profile = await github(route(user, emails)).provider.fetchProfile(fetchArgs);
      expect(profile).toMatchObject({ email: null, emailVerified: false, displayName: "octo", avatarUrl: null, subject: "1" });
    }
  });

  it("rejects ids that are not positive safe integers", async () => {
    for (const id of ["abc", "12", 0, -4, 1.5, null, 2 ** 60]) {
      const error = await failure(github(route({ id, login: "octo" }, [])).provider.fetchProfile(fetchArgs));
      expect(error.code).toBe("provider_error");
    }
  });

  it("fails on provider errors, including 200 with an error field, without leaking secrets", async () => {
    const cases: Handler[] = [
      route({}, [], { error: "bad_verification_code", error_description: `${SECRET} ${TOKEN}` }),
      route({}, [], {}),
      () => json({ message: "nope" }, 401),
      () => new Response("<html>", { status: 200 }),
      (url) => (url.endsWith("/user") ? json({ id: 1, login: "o" }) : url.includes("access_token") ? json({ access_token: TOKEN }) : json({ message: "x" }, 500)),
      (url) => (url.endsWith("/user/emails") ? json({ not: "a list" }) : route({ id: 1, login: "o" }, [])(url, {})),
      () => {
        throw new TypeError(`boom ${SECRET} ${TOKEN}`);
      },
    ];
    for (const handler of cases) {
      const error = await failure(github(handler).provider.fetchProfile(fetchArgs));
      expect(error.message).not.toContain(TOKEN);
      expect(error.message).not.toContain(SECRET);
      expect(error.message).not.toContain("the-code");
    }
  });

  it("times out", async () => {
    const hang: Handler = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const error = await failure(github(hang, 20).provider.fetchProfile(fetchArgs));
    expect(error.message).toMatch(/timed out/u);
  });

  it("never follows redirects and cancels the body of a non-2xx response", async () => {
    const cancel = vi.fn(async () => undefined);
    const stub = github(() => {
      const response = new Response("denied", { status: 500 });
      Object.defineProperty(response, "body", { value: { cancel } });
      return response;
    });
    await failure(stub.provider.fetchProfile(fetchArgs));
    expect(stub.calls[0]?.init.redirect).toBe("error");
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe("mock provider", () => {
  const apiBaseUrl = "http://localhost:4000";
  const mockRedirect = `${apiBaseUrl}/api/v1/auth/oauth/mock/callback`;
  const verifier = "v".repeat(43);
  const submitted = { subject: "m-1", email: "m@x.io", emailVerified: true, displayName: "Mock" };

  it("builds the authorize URL pointing at the mock form", () => {
    const provider = new MockOAuthProvider({ apiBaseUrl });
    const url = new URL(provider.authorizeUrl({ state: "st", codeChallenge: "ch", redirectUri: mockRedirect }));
    expect(url.origin + url.pathname).toBe(`${apiBaseUrl}/api/v1/auth/oauth/mock/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ state: "st", code_challenge: "ch", redirect_uri: mockRedirect });
  });

  it("redeems a code once and returns a mock profile", async () => {
    const provider = new MockOAuthProvider({ apiBaseUrl });
    const code = provider.issueCode(submitted, { codeChallenge: codeChallengeS256(verifier), redirectUri: mockRedirect });
    expect(await provider.fetchProfile({ code, codeVerifier: verifier, redirectUri: mockRedirect })).toEqual({
      provider: "mock",
      issuer: "http://mock.spark.local",
      subject: "m-1",
      email: "m@x.io",
      emailVerified: true,
      displayName: "Mock",
      avatarUrl: null,
    });
    await failure(provider.fetchProfile({ code, codeVerifier: verifier, redirectUri: mockRedirect }));
  });

  it("burns the code on challenge or redirect mismatch", async () => {
    const provider = new MockOAuthProvider({ apiBaseUrl });
    const issue = () => provider.issueCode(submitted, { codeChallenge: codeChallengeS256(verifier), redirectUri: mockRedirect });
    let code = issue();
    await failure(provider.fetchProfile({ code, codeVerifier: "w".repeat(43), redirectUri: mockRedirect }));
    await failure(provider.fetchProfile({ code, codeVerifier: verifier, redirectUri: mockRedirect }));
    code = issue();
    await failure(provider.fetchProfile({ code, codeVerifier: verifier, redirectUri: "http://evil/cb" }));
    await failure(provider.fetchProfile({ code: "unknown", codeVerifier: verifier, redirectUri: mockRedirect }));
  });

  it("expires codes after five minutes", async () => {
    let now = 1_000;
    const provider = new MockOAuthProvider({ apiBaseUrl }, { now: () => now });
    const code = provider.issueCode(submitted, { codeChallenge: codeChallengeS256(verifier), redirectUri: mockRedirect });
    now += 5 * 60_000 + 1;
    await failure(provider.fetchProfile({ code, codeVerifier: verifier, redirectUri: mockRedirect }));
  });

  it("escapes every interpolated value in the form", () => {
    const html = renderMockAuthorizeForm({
      action: `/a?x="><script>alert(1)</script>`,
      state: `"><img src=x onerror=alert(1)>`,
      codeChallenge: "<b>c</b>",
      redirectUri: `'><svg onload=alert(2)>`,
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&quot;");
    expect(html).toContain("&#39;");
    expect(html).toMatch(/name="subject"/u);
    expect(html).toMatch(/name="email"/u);
  });
});

describe("provider registry", () => {
  const base = { apiBaseUrl: "https://api.spark.test", oauthMock: false, googleClientId: undefined, googleClientSecret: undefined, githubClientId: undefined, githubClientSecret: undefined };

  it("computes the callback URL", () => {
    expect(oauthRedirectUri(base, "github")).toBe("https://api.spark.test/api/v1/auth/oauth/github/callback");
  });

  it("includes only configured providers", () => {
    const ids = (config: Record<string, unknown>) => [...buildOAuthProviders({ ...base, ...config }).keys()].sort();
    expect(ids({})).toEqual([]);
    expect(ids({ googleClientId: "g", googleClientSecret: "s" })).toEqual(["google"]);
    expect(ids({ githubClientId: "g", githubClientSecret: "s" })).toEqual(["github"]);
    expect(ids({ googleClientId: "g" })).toEqual([]);
    expect(ids({ oauthMock: true })).toEqual(["mock"]);
    expect(ids({ oauthMock: true, googleClientId: "g", googleClientSecret: "s", githubClientId: "h", githubClientSecret: "t" })).toEqual(["github", "google", "mock"]);
    const provider: OAuthProvider | undefined = buildOAuthProviders({ ...base, githubClientId: "h", githubClientSecret: "t" }).get("github");
    expect(provider?.name).toBe("GitHub");
  });

  it("refuses the mock provider when NODE_ENV is production, even if the flag is set", () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      expect([...buildOAuthProviders({ ...base, oauthMock: true }).keys()]).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  });
});
