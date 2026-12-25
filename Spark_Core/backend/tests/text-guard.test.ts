import { describe, expect, it } from "vitest";

import { buildApp, buildAuthApp } from "../src/app.js";
import { loadAuthConfig, loadConfig } from "../src/config.js";
import { fakePool, principalRow } from "./fake-pool.js";

const cookie = `spark_session=${"b".repeat(64)}`;
const id = "11111111-1111-4111-8111-111111111111";
const NUL = "a\u0000b";

async function harness() {
  const { pool, calls } = fakePool([["platform_roles", () => [principalRow]]]);
  const app = await buildApp({ config: loadConfig({ NODE_ENV: "test" }), pool, rateLimit: false, logger: false });
  return { app, calls };
}

describe("text that PostgreSQL cannot hold", () => {
  it.each([
    ["a body field", { method: "POST", url: "/api/v1/workspaces", payload: { name: NUL, slug: "acme-co" } }],
    ["a nested body field", { method: "PUT", url: `/api/v1/projects/${id}/phases`, payload: { phases: [{ name: NUL, plannedStart: "2026-01-01", plannedEnd: "2026-01-02" }] } }],
    ["a body key", { method: "POST", url: `/api/v1/projects/${id}/methodology`, payload: { to: "kanban", reason: "Clear", columns: [{ name: "A", category: "todo" }], mapping: { [NUL]: id } } }],
    ["a query parameter", { method: "GET", url: `/api/v1/projects/${id}/issues?q=a%00b` }],
    ["a staff query parameter", { method: "GET", url: "/api/v1/admin/users?q=a%00b" }],
    ["a path parameter", { method: "GET", url: "/api/v1/communities/a%00b" }],
  ] as const)("answers 400 for a NUL character in %s before the database", async (_where, request) => {
    const { app, calls } = await harness();
    const response = await app.inject({ ...request, headers: { cookie } });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "bad_request", detail: "Text must not contain a NUL character." });
    expect(calls).toHaveLength(0);
  });

  it("answers 400 at sign-up in the auth process too", async () => {
    const { pool, calls } = fakePool();
    const app = await buildAuthApp({ config: loadAuthConfig({ NODE_ENV: "test" }), pool, rateLimit: false, logger: false });
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-up", payload: { email: "a@example.com", password: "Long-Enough-Pass-1", displayName: NUL } });
    expect(response.statusCode).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("lets ordinary text through, also the six characters \\u0000 written out", async () => {
    const { app, calls } = await harness();
    await app.inject({ method: "POST", url: "/api/v1/workspaces", headers: { cookie }, payload: { name: "Café \\u0000 \u0001", slug: "acme-co" } });
    expect(calls.some(({ sql }) => sql.includes("ws_create_workspace"))).toBe(true);
  });
});
