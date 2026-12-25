import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";

import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";

import { buildApp, buildAuthApp } from "../src/app.js";
import { loadAuthConfig, loadConfig } from "../src/config.js";
import { hashPassword } from "../src/infrastructure/database/password.js";
import { ACCOUNT_ROUTES } from "../src/routes/account-routes.js";
import { OAUTH_ROUTES } from "../src/routes/oauth-routes-table.js";
import { fakePool, principalRow } from "./fake-pool.js";
import { fakeRedis } from "./fake-redis.js";

const open: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((app) => app.close()));
});

// A real auth process on an ephemeral loopback port, backed by a fake login pool.
async function startAuthService(handlers: Parameters<typeof fakePool>[0]) {
  const auth = await buildAuthApp({ config: loadAuthConfig({ NODE_ENV: "test" }), pool: fakePool(handlers).pool, rateLimit: false, logger: false });
  open.push(auth);
  const seen: Array<{ forwardedFor: string | undefined; cookie: string | undefined; ip: string; id: string }> = [];
  auth.addHook("onRequest", async (request) => {
    seen.push({ forwardedFor: request.headers["x-forwarded-for"] as string | undefined, cookie: request.headers.cookie, ip: request.ip, id: request.id });
  });
  const address = await auth.listen({ host: "127.0.0.1", port: 0 });
  return { url: address, seen };
}

async function api(authServiceUrl: string, fetchImpl?: typeof fetch) {
  const app = await buildApp({ config: loadConfig({ NODE_ENV: "test", AUTH_SERVICE_URL: authServiceUrl }), pool: fakePool().pool, rateLimit: false, logger: false, fetchImpl });
  open.push(app);
  return app;
}

describe("API forwarding to the auth process", () => {
  it("relays status, body and the session cookie, and forwards the client address", async () => {
    const hash = await hashPassword("the-right-password");
    const service = await startAuthService([
      ["auth_password_login", () => [{ user_id: principalRow.user_id, password_hash: hash, status: "active" }]],
      ["auth_start_session", () => [principalRow]],
    ]);
    const app = await api(service.url);
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/password/sign-in",
      payload: { email: "admin@example.com", password: "the-right-password" },
      headers: { cookie: "theme=dark; spark_session=old-token" },
      remoteAddress: "203.0.113.7",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ user: { id: principalRow.user_id } });
    expect(String(response.headers["set-cookie"])).toMatch(/^spark_session=[0-9a-f]{64};.*HttpOnly/);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    // The auth process trusts the API hop, so its rate limiter keys on the real client address,
    // and both processes log the same request id.
    expect(service.seen[0]).toEqual({ forwardedFor: "203.0.113.7", cookie: "spark_session=old-token", ip: "203.0.113.7", id: response.headers["x-request-id"] });
  });

  it("relays auth-process problem responses with the public URL", async () => {
    const service = await startAuthService([]);
    const app = await api(service.url);
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-in", payload: { email: "nobody@example.com", password: "whatever-123" } });
    expect(response.statusCode).toBe(401);
    expect(response.headers["content-type"]).toContain("application/problem+json");
    expect(response.json()).toMatchObject({ code: "invalid_credentials", instance: "/api/v1/auth/password/sign-in" });
  });

  it("relays every Set-Cookie value, Retry-After, non-JSON bodies and the query string", async () => {
    let forwardedUrl = "";
    let forwardedBody: unknown;
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      forwardedUrl = String(input);
      forwardedBody = init?.body;
      const headers = new Headers({ "content-type": "text/plain", "retry-after": "30" });
      headers.append("set-cookie", "a=1; Path=/");
      headers.append("set-cookie", "b=2; Path=/");
      return new Response("slow down", { status: 429, headers });
    }) as typeof fetch;
    const app = await api("http://127.0.0.1:4100", fetchImpl);
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-in?next=%2Fworkspace", payload: { email: "a@example.com", password: "x" } });
    expect(response.statusCode).toBe(429);
    expect(response.headers["retry-after"]).toBe("30");
    expect(response.headers["set-cookie"]).toEqual(["a=1; Path=/", "b=2; Path=/"]);
    expect(response.headers["content-type"]).toContain("text/plain");
    expect(response.body).toBe("slow down");
    expect(forwardedUrl).toBe("http://127.0.0.1:4100/api/v1/auth/password/sign-in?next=%2Fworkspace");
    expect(forwardedBody).toBe(JSON.stringify({ email: "a@example.com", password: "x" }));
  });

  // A real socket: inject() would clean up these request lines before the API sees them.
  it.each([
    ["GET", "http://internal.example/api/v1/auth/oauth/providers?a=1", "/api/v1/auth/oauth/providers?a=1"],
    ["POST", "http://internal.example/api/v1/auth/password/sign-in", "/api/v1/auth/password/sign-in"],
    ["DELETE", "/api/v1/auth/identities/..\\..\\..\\..\\health", "/api/v1/auth/identities/..%5C..%5C..%5C..%5Chealth"],
    ["GET", "/api/v1/auth/oauth/..%2F..%2Fsessions%3F/start", "/api/v1/auth/oauth/..%2F..%2Fsessions%3F/start"],
    ["DELETE", "/api/v1/auth/identities/..", null],
    ["DELETE", "/api/v1/auth/sessions/%2e%2E", null],
  ])("contacts only the auth process, on the matched route: %s %s", async (method, path, expected) => {
    const contacted: string[] = [];
    const app = await api("http://127.0.0.1:4100", (async (input: string | URL | Request) => {
      contacted.push(String(input));
      return new Response("{}", { status: 200 });
    }) as typeof fetch);
    await app.listen({ host: "127.0.0.1", port: 0 });
    const { port } = app.server.address() as AddressInfo;
    const status = await new Promise<number | undefined>((done, fail) => {
      httpRequest({ host: "127.0.0.1", port, method, path, agent: false }, (response) => { response.resume(); done(response.statusCode); }).on("error", fail).end();
    });
    expect(contacted).toEqual(expected === null ? [] : [`http://127.0.0.1:4100${expected}`]);
    expect(status).toBe(expected === null ? 404 : 200);
  });

  it("refuses a cross-site mutation whose path is percent-encoded", async () => {
    let contacted = false;
    const app = await api("http://127.0.0.1:4100", (async () => { contacted = true; return new Response("{}"); }) as typeof fetch);
    for (const url of ["/%61pi/v1/auth/sessions/revoke-others", "/%61pi/v1/auth/sign-out"]) {
      const response = await app.inject({ method: "POST", url, headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" } });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ code: "origin_not_allowed" });
    }
    expect(contacted).toBe(false);
  });

  it("sends a browser back to the login page when an OAuth start collides with another change", async () => {
    const auth = await buildAuthApp({
      config: loadAuthConfig({ NODE_ENV: "test", GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" }),
      pool: fakePool([["auth_session_principal", () => { throw Object.assign(new Error("deadlock detected"), { code: "40P01" }); }]]).pool,
      redis: fakeRedis().redis, rateLimit: false, logger: false,
    });
    open.push(auth);
    const response = await auth.inject({ method: "GET", url: "/api/v1/auth/oauth/google/start?intent=link", headers: { cookie: `spark_session=${"d".repeat(64)}` } });
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe("http://localhost:3000/login?oauth_error=provider_error");
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it("forwards a JSON null body unchanged so validation errors stay the same", async () => {
    const service = await startAuthService([]);
    const app = await api(service.url);
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-up", payload: "null", headers: { "content-type": "application/json" } });
    expect(response.statusCode).toBe(400);
    expect(response.json().detail).toMatch(/body must be object/);
  });

  it("answers 503 when the response body stalls or the request times out", async () => {
    const timedOut = (async () => { throw new DOMException("timed out", "TimeoutError"); }) as typeof fetch;
    expect((await (await api("http://127.0.0.1:4100", timedOut)).inject({ method: "POST", url: "/api/v1/auth/password/sign-in", payload: {} })).statusCode).toBe(503);
    const brokenBody = (async () => new Response(new ReadableStream({ start(controller) { controller.error(new Error("stalled")); } }), { status: 200 })) as typeof fetch;
    const response = await (await api("http://127.0.0.1:4100", brokenBody)).inject({ method: "POST", url: "/api/v1/auth/password/sign-in", payload: {} });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ code: "auth_unavailable" });
  });

  it("answers 503 when the auth process is unreachable", async () => {
    const app = await api("http://127.0.0.1:9");
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-up", payload: { displayName: "A", email: "a@example.com", password: "a-long-password-123" } });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ code: "auth_unavailable" });
  });
});

describe("API forwarding of OAuth navigations when the auth process is down", () => {
  it("redirects GET start and callback to the login page instead of answering JSON", async () => {
    const app = await api("http://127.0.0.1:9");
    for (const url of ["/api/v1/auth/oauth/google/start", "/api/v1/auth/oauth/google/start?intent=link", `/api/v1/auth/oauth/github/callback?code=x&state=${"a".repeat(64)}`]) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe("http://localhost:3000/login?oauth_error=provider_error");
    }
    // Data routes keep answering JSON.
    expect((await app.inject({ method: "GET", url: "/api/v1/auth/oauth/signup" })).statusCode).toBe(503);
    expect((await app.inject({ method: "GET", url: "/api/v1/auth/oauth/providers" })).statusCode).toBe(503);
  });
});

describe("API forwarding of account-security routes", () => {
  const token = "ab".repeat(32);
  const id = "22222222-2222-4222-8222-222222222222";
  const requests = [
    { method: "POST", url: "/api/v1/auth/email-verification", payload: undefined },
    { method: "POST", url: "/api/v1/auth/email-verification/confirm", payload: { token } },
    { method: "POST", url: "/api/v1/auth/email-verification/invitation", payload: { token } },
    { method: "POST", url: "/api/v1/auth/password/forgot", payload: { email: "a@example.com" } },
    { method: "POST", url: "/api/v1/auth/password/reset", payload: { token, password: "a-long-password-123" } },
    { method: "POST", url: "/api/v1/auth/password/change", payload: { currentPassword: "x", newPassword: "a-long-password-123" } },
    { method: "GET", url: "/api/v1/auth/sessions", payload: undefined },
    { method: "DELETE", url: `/api/v1/auth/sessions/${id}`, payload: undefined },
    { method: "POST", url: "/api/v1/auth/sessions/revoke-others", payload: undefined },
  ] as const;

  function recorder() {
    const seen: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(input), method: String(init?.method), headers: init?.headers as Record<string, string>, body: init?.body });
      return init?.method === "DELETE"
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify({ status: "ok" }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    return { seen, fetchImpl };
  }

  it.each(requests)("forwards $method $url with method, body, cookie and user agent", async (request) => {
    const { seen, fetchImpl } = recorder();
    const { pool, calls } = fakePool();
    const app = await buildApp({ config: loadConfig({ NODE_ENV: "test", AUTH_SERVICE_URL: "http://127.0.0.1:4100" }), pool, rateLimit: false, logger: false, fetchImpl });
    open.push(app);
    const response = await app.inject({
      method: request.method,
      url: request.url,
      ...(request.payload ? { payload: request.payload } : {}),
      headers: { cookie: "theme=dark; spark_session=abc", "user-agent": "TestAgent/1.0" },
    });
    expect(response.statusCode).toBe(request.method === "DELETE" ? 204 : 200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: `http://127.0.0.1:4100${request.url}`, method: request.method });
    expect(seen[0]?.headers).toMatchObject({ cookie: "spark_session=abc", "user-agent": "TestAgent/1.0" });
    expect(seen[0]?.body).toBe(request.payload ? JSON.stringify(request.payload) : undefined);
    // The API never runs a credential function itself: it only relays.
    expect(calls).toHaveLength(0);
  });

  it.each(requests.filter((request) => request.method !== "GET"))("refuses a cross-origin $method $url before forwarding", async (request) => {
    const { seen, fetchImpl } = recorder();
    const app = await buildApp({ config: loadConfig({ NODE_ENV: "test", AUTH_SERVICE_URL: "http://127.0.0.1:4100" }), pool: fakePool().pool, rateLimit: false, logger: false, fetchImpl });
    open.push(app);
    for (const headers of [{ origin: "https://evil.example" }, { "sec-fetch-site": "cross-site" }]) {
      const response = await app.inject({ method: request.method, url: request.url, ...(request.payload ? { payload: request.payload } : {}), headers });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ code: "origin_not_allowed" });
    }
    expect(seen).toHaveLength(0);
  });

  it("relays account problem responses from the auth process", async () => {
    const service = await startAuthService([["auth_verify_email", () => [{ outcome: "expired_token", user_id: principalRow.user_id }]]]);
    const app = await api(service.url);
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/email-verification/confirm", payload: { token } });
    expect(response.statusCode).toBe(410);
    expect(response.json()).toMatchObject({ code: "token_expired", instance: "/api/v1/auth/email-verification/confirm" });
  });

  it("registers every account route in the API", async () => {
    const app = await buildApp({ config: loadConfig({ NODE_ENV: "test" }), pool: fakePool().pool, rateLimit: false, logger: false });
    open.push(app);
    for (const route of ACCOUNT_ROUTES) expect(app.hasRoute({ method: route.method, url: route.url })).toBe(true);
  });
});

describe("API forwarding of OAuth routes", () => {
  const stateCookie = "ab".repeat(32);
  const signupCookie = "cd".repeat(32);

  function recorder(respond: () => Response) {
    const seen: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(input), method: String(init?.method), headers: init?.headers as Record<string, string>, body: init?.body });
      return respond();
    }) as typeof fetch;
    return { seen, fetchImpl };
  }
  const redirect = () => {
    const headers = new Headers({ location: "http://localhost:3000/workspace" });
    headers.append("set-cookie", "spark_session=tok; Path=/; HttpOnly");
    headers.append("set-cookie", "spark_oauth=; Path=/api/v1/auth/oauth; Max-Age=0");
    return new Response(null, { status: 302, headers });
  };
  async function apiWith(fetchImpl: typeof fetch) {
    const app = await buildApp({ config: loadConfig({ NODE_ENV: "test", AUTH_SERVICE_URL: "http://127.0.0.1:4100" }), pool: fakePool().pool, rateLimit: false, logger: false, fetchImpl });
    open.push(app);
    return app;
  }
  const allCookies = `theme=dark; spark_session=abc; spark_oauth=${stateCookie}; spark_oauth_signup=${signupCookie}; other=1`;

  it("relays the redirect, its Location and every Set-Cookie, keeps the query, and accepts a cross-site navigation", async () => {
    const { seen, fetchImpl } = recorder(redirect);
    const app = await apiWith(fetchImpl);
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/auth/oauth/google/callback?code=c%2Fd&state=s&scope=a+b",
      headers: { cookie: allCookies, "sec-fetch-site": "cross-site" },
    });
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe("http://localhost:3000/workspace");
    expect(response.headers["set-cookie"]).toEqual(["spark_session=tok; Path=/; HttpOnly", "spark_oauth=; Path=/api/v1/auth/oauth; Max-Age=0"]);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(seen[0]?.url).toBe("http://127.0.0.1:4100/api/v1/auth/oauth/google/callback?code=c%2Fd&state=s&scope=a+b");
  });

  it("forwards only the session and the two OAuth cookies on OAuth routes", async () => {
    const { seen, fetchImpl } = recorder(redirect);
    const app = await apiWith(fetchImpl);
    for (const url of ["/api/v1/auth/oauth/github/start?intent=link", "/api/v1/auth/oauth/github/callback?code=c&state=s", "/api/v1/auth/oauth/signup"]) {
      await app.inject({ method: "GET", url, headers: { cookie: allCookies } });
    }
    await app.inject({ method: "POST", url: "/api/v1/auth/oauth/signup", payload: { displayName: "Ada" }, headers: { cookie: allCookies } });
    expect(seen).toHaveLength(4);
    for (const request of seen) {
      expect(request.headers.cookie).toBe(`spark_session=abc; spark_oauth=${stateCookie}; spark_oauth_signup=${signupCookie}`);
    }
    expect(seen[3]?.body).toBe(JSON.stringify({ displayName: "Ada" }));
  });

  it("forwards only the session cookie on other routes, including identities", async () => {
    const { seen, fetchImpl } = recorder(() => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    const app = await apiWith(fetchImpl);
    await app.inject({ method: "GET", url: "/api/v1/auth/identities", headers: { cookie: allCookies } });
    await app.inject({ method: "DELETE", url: "/api/v1/auth/identities/github", headers: { cookie: allCookies } });
    await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-in", payload: { email: "a@example.com", password: "x" }, headers: { cookie: allCookies } });
    expect(seen.map((request) => request.headers.cookie)).toEqual(["spark_session=abc", "spark_session=abc", "spark_session=abc"]);
    expect(seen.map((request) => `${request.method} ${new URL(request.url).pathname}`)).toEqual([
      "GET /api/v1/auth/identities",
      "DELETE /api/v1/auth/identities/github",
      "POST /api/v1/auth/password/sign-in",
    ]);
  });

  it("refuses a cross-site signup confirmation and unlink before forwarding", async () => {
    const { seen, fetchImpl } = recorder(redirect);
    const app = await apiWith(fetchImpl);
    for (const [method, url, payload] of [["POST", "/api/v1/auth/oauth/signup", { displayName: "Ada" }], ["DELETE", "/api/v1/auth/identities/github", undefined]] as const) {
      for (const headers of [{ origin: "https://evil.example" }, { "sec-fetch-site": "cross-site" }]) {
        const response = await app.inject({ method, url, ...(payload ? { payload } : {}), headers });
        expect(response.statusCode).toBe(403);
      }
    }
    expect(seen).toHaveLength(0);
  });

  it("registers every OAuth route (the mock form outside production only)", async () => {
    const app = await apiWith(recorder(redirect).fetchImpl);
    for (const route of OAUTH_ROUTES) expect(app.hasRoute({ method: route.method, url: route.url })).toBe(true);
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const production = await apiWith(recorder(redirect).fetchImpl);
      for (const route of OAUTH_ROUTES) expect(production.hasRoute({ method: route.method, url: route.url })).toBe(!route.mockOnly);
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  });

  it("runs a mock sign-in end to end through the API and the auth process", async () => {
    const config = loadAuthConfig({ NODE_ENV: "test", OAUTH_MOCK: "1" });
    const { pool } = fakePool([["auth_oauth_sign_in", () => [{ outcome: "signed_in", ...principalRow }]]]);
    const auth = await buildAuthApp({ config, pool, redis: fakeRedis().redis, rateLimit: false, logger: false });
    open.push(auth);
    const app = await api(await auth.listen({ host: "127.0.0.1", port: 0 }));
    const cookieOf = (response: { headers: Record<string, unknown> }, name: string) =>
      [response.headers["set-cookie"]].flat().map(String).find((cookie) => cookie.startsWith(`${name}=`))?.split(";")[0] ?? "";

    const start = await app.inject({ method: "GET", url: "/api/v1/auth/oauth/mock/start", headers: { "sec-fetch-site": "cross-site" } });
    expect(start.statusCode).toBe(302);
    const authorize = new URL(String(start.headers.location));
    const stateCookieHeader = cookieOf(start, "spark_oauth");
    expect(stateCookieHeader).toMatch(/^spark_oauth=[0-9a-f]{64}$/u);

    const page = await app.inject({ method: "GET", url: `${authorize.pathname}${authorize.search}` });
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(String(page.headers["content-security-policy"])).toContain("form-action 'self' http://localhost:3000");

    // The form posts from the API's own origin, which is not an allowed frontend origin; it is exempt from the guard.
    const submit = await app.inject({
      method: "POST",
      url: "/api/v1/auth/oauth/mock/authorize",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "http://localhost:4000", "sec-fetch-site": "same-origin" },
      payload: new URLSearchParams({
        state: authorize.searchParams.get("state") ?? "",
        code_challenge: authorize.searchParams.get("code_challenge") ?? "",
        redirect_uri: authorize.searchParams.get("redirect_uri") ?? "",
        subject: "mock-1",
        display_name: "Mock One",
      }).toString(),
    });
    expect(submit.statusCode).toBe(302);
    const back = new URL(String(submit.headers.location));

    const done = await app.inject({ method: "GET", url: `${back.pathname}${back.search}`, headers: { cookie: stateCookieHeader } });
    expect(done.statusCode).toBe(302);
    expect(done.headers.location).toBe("http://localhost:3000/workspace");
    expect(cookieOf(done, "spark_session")).toMatch(/^spark_session=[0-9a-f]{64}$/u);
    expect([done.headers["set-cookie"]].flat().join("\n")).toContain("spark_oauth=; Path=/api/v1/auth/oauth; HttpOnly; SameSite=Lax; Max-Age=0");
  });
});

describe("OAuth hardening on the API side", () => {
  const upstream = () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(null, { status: 302, headers: { location: "https://idp.test/authorize" } });
    }) as typeof fetch;
    return { fetchImpl, calls: () => calls };
  };
  const limited = async (fetchImpl: typeof fetch) => {
    const app = await buildApp({ config: loadConfig({ NODE_ENV: "test", AUTH_SERVICE_URL: "http://127.0.0.1:4100" }), pool: fakePool().pool, redis: fakeRedis({ limiter: true }).redis, logger: false, fetchImpl });
    open.push(app);
    return app;
  };
  const withNodeEnv = async (value: string, run: () => Promise<void>) => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = value;
    try {
      await run();
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  };

  it("redirects the 21st start to the login page without reaching the auth process", async () => {
    const { fetchImpl, calls } = upstream();
    const app = await limited(fetchImpl);
    for (let index = 0; index < 20; index += 1) expect((await app.inject({ method: "GET", url: "/api/v1/auth/oauth/google/start", headers: { "sec-fetch-site": "cross-site" } })).statusCode).toBe(302);
    const over = await app.inject({ method: "GET", url: "/api/v1/auth/oauth/google/start", headers: { cookie: `spark_oauth=${"ab".repeat(32)}` } });
    expect(over.statusCode).toBe(302);
    expect(over.headers.location).toBe("http://localhost:3000/login?oauth_error=rate_limited");
    expect(over.headers["retry-after"]).toBeDefined();
    expect(over.headers["cache-control"]).toBe("private, no-store");
    const cookies = [over.headers["set-cookie"]].flat().map(String);
    expect(cookies.some((cookie) => cookie.startsWith("spark_oauth=;") && cookie.includes("Max-Age=0"))).toBe(true);
    expect(cookies.some((cookie) => cookie.startsWith("spark_oauth_signup=;") && cookie.includes("Max-Age=0"))).toBe(true);
    expect(calls()).toBe(20);
  });

  it("redirects the 31st callback and keeps the JSON 429 for the 11th signup confirmation", async () => {
    const { fetchImpl } = upstream();
    const app = await limited(fetchImpl);
    for (let index = 0; index < 30; index += 1) await app.inject({ method: "GET", url: "/api/v1/auth/oauth/google/callback?code=c&state=s" });
    const callback = await app.inject({ method: "GET", url: "/api/v1/auth/oauth/google/callback?code=c&state=s" });
    expect(callback.statusCode).toBe(302);
    expect(callback.headers.location).toBe("http://localhost:3000/login?oauth_error=rate_limited");
    for (let index = 0; index < 10; index += 1) await app.inject({ method: "POST", url: "/api/v1/auth/oauth/signup", payload: { displayName: "Ada" } });
    const signup = await app.inject({ method: "POST", url: "/api/v1/auth/oauth/signup", payload: { displayName: "Ada" } });
    expect(signup.statusCode).toBe(429);
    expect(signup.headers["content-type"]).toContain("application/problem+json");
    expect(signup.headers.location).toBeUndefined();
  });

  it("exempts the mock form from the origin guard only while the mock routes exist", async () => {
    const post = (app: FastifyInstance) =>
      app.inject({ method: "POST", url: "/api/v1/auth/oauth/mock/authorize", payload: "a=b", headers: { "content-type": "application/x-www-form-urlencoded", "sec-fetch-site": "cross-site" } });
    const { fetchImpl } = upstream();
    const dev = await buildApp({ config: loadConfig({ NODE_ENV: "test" }), pool: fakePool().pool, rateLimit: false, logger: false, fetchImpl });
    open.push(dev);
    expect((await post(dev)).statusCode).toBe(302);
    await withNodeEnv("production", async () => {
      const production = await buildApp({ config: loadConfig({ NODE_ENV: "test" }), pool: fakePool().pool, rateLimit: false, logger: false, fetchImpl });
      open.push(production);
      const response = await post(production);
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ code: "origin_not_allowed" });
    });
  });
});
