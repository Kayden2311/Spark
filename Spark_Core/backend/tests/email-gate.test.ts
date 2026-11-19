import { describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { fakePool, principalRow } from "./fake-pool.js";

const config = loadConfig({ NODE_ENV: "test" });
const cookie = `spark_session=${"d".repeat(64)}`;
const communityId = "5b1c7c62-2f62-4f8e-9a3c-5d3f1f0a9e11";

async function send(emailVerified: boolean, request: { method: "GET" | "POST"; url: string; payload?: object }) {
  const { pool, calls } = fakePool([["auth_session_principal", () => [{ ...principalRow, email_verified: emailVerified }]]]);
  const app = await buildApp({ config, pool, rateLimit: false, logger: false });
  try {
    const response = await app.inject({ ...request, headers: { cookie } });
    return { response, calls };
  } finally {
    await app.close();
  }
}

describe("GET /api/v1/me", () => {
  it.each([true, false])("exposes emailVerified=%s and keeps working for unverified users", async (verified) => {
    const { response } = await send(verified, { method: "GET", url: "/api/v1/me" });
    expect(response.statusCode).toBe(200);
    expect(response.json().user).toMatchObject({ emailVerified: verified });
  });
});

describe("email verification gate", () => {
  const routes = [
    { name: "a workspace route", method: "GET", url: "/api/v1/workspaces" },
    { name: "a workspace write", method: "POST", url: "/api/v1/workspaces", payload: { name: "Acme", slug: "acme" } },
    { name: "a community write", method: "POST", url: `/api/v1/communities/${communityId}/join` },
    { name: "my communities", method: "GET", url: "/api/v1/me/communities" },
    { name: "an admin route", method: "GET", url: "/api/v1/admin/overview" },
  ] as const;

  it.each(routes)("answers 403 email_unverified on $name before any other check", async (route) => {
    const { response, calls } = await send(false, route);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: "email_unverified", detail: "Confirm your email address to continue." });
    expect(response.headers["content-type"]).toContain("application/problem+json");
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(calls.some((call) => call.sql.includes("spark.ws_") || call.sql.includes("set_config"))).toBe(false);
  });

  it("lets a verified principal through the gate", async () => {
    const { response } = await send(true, { method: "GET", url: "/api/v1/workspaces" });
    expect(response.statusCode).toBe(200);
  });

  it("still answers 401 first for a missing or unknown session", async () => {
    const { pool } = fakePool([["auth_session_principal", () => []]]);
    const app = await buildApp({ config, pool, rateLimit: false, logger: false });
    expect((await app.inject({ method: "GET", url: "/api/v1/workspaces" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/v1/workspaces", headers: { cookie } })).json()).toMatchObject({ code: "session_expired" });
    await app.close();
  });
});
