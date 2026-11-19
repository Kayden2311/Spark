import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { buildAuthApp } from "../src/app.js";
import { loadAuthConfig } from "../src/config.js";
import { hashPassword } from "../src/infrastructure/database/password.js";
import { dbError, fakePool, principalRow } from "./fake-pool.js";

const config = loadAuthConfig({ NODE_ENV: "test" });
const signUpBody = { displayName: "New User", email: "new@example.com", password: "a-long-password-123" };

async function authApp(pool: ReturnType<typeof fakePool>["pool"]) {
  return buildAuthApp({ config, pool, rateLimit: false, logger: false });
}

describe("auth process credential routes", () => {
  it("maps only the duplicate-email constraint to 409", async () => {
    const duplicate = await authApp(fakePool([["auth_register_password", () => dbError("23505", "user_emails_normalized_email_key")]]).pool);
    const response = await duplicate.inject({ method: "POST", url: "/api/v1/auth/password/sign-up", payload: signUpBody });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: "email_already_exists" });
    await duplicate.close();

    const otherConflict = await authApp(fakePool([["auth_register_password", () => dbError("23505", "workspaces_slug_key")]]).pool);
    expect((await otherConflict.inject({ method: "POST", url: "/api/v1/auth/password/sign-up", payload: signUpBody })).statusCode).toBe(500);
    await otherConflict.close();
  });

  it("signs up without creating a workspace", async () => {
    const { pool } = fakePool([["auth_register_password", () => [{ user_id: principalRow.user_id, workspace_id: null, workspace_name: null, workspace_slug: null }]]]);
    const app = await authApp(pool);
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-up", payload: signUpBody });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ user: { role: "member", platformRoles: [] }, workspace: null, workspaces: [], platformRoles: [] });
    await app.close();
  });

  describe("sign-up with an invitation token", () => {
    const invitationToken = "ab".repeat(32);
    const register: [string, () => unknown[]] = ["auth_register_password", () => [{ user_id: principalRow.user_id, workspace_id: null, workspace_name: null, workspace_slug: null }]];
    const sqlOf = (calls: Array<{ sql: string }>) => calls.map((call) => call.sql.trim().split("(")[0] ?? "");

    it("registers and proves the invitation in one transaction, reporting emailVerified", async () => {
      const { pool, calls } = fakePool([register, ["auth_verify_email_by_invitation", () => [{ result: "verified" }]]]);
      const app = await authApp(pool);
      const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-up", payload: { ...signUpBody, invitationToken } });
      expect(response.statusCode).toBe(201);
      expect(response.json()).toMatchObject({ user: { emailVerified: true } });
      const order = calls.map((call) => call.sql);
      const begin = order.indexOf("BEGIN");
      const registerAt = order.findIndex((sql) => sql.includes("auth_register_password"));
      const proofAt = order.findIndex((sql) => sql.includes("auth_verify_email_by_invitation"));
      const commit = order.indexOf("COMMIT");
      expect(begin).toBeGreaterThanOrEqual(0);
      expect(begin).toBeLessThan(registerAt);
      expect(registerAt).toBeLessThan(proofAt);
      expect(proofAt).toBeLessThan(commit);
      expect(order.filter((sql) => sql === "BEGIN")).toHaveLength(1);
      // The proof uses the new session's hash (the cookie value) and the hashed invitation token.
      const proof = calls[proofAt];
      expect(proof?.params[1]).toEqual(createHash("sha256").update(invitationToken).digest());
      expect(String(response.headers["set-cookie"])).toMatch(/^spark_session=[0-9a-f]{64};/);
      expect(sqlOf(calls)).not.toContain("ROLLBACK");
      await app.close();
    });

    it("still creates the account unverified when the invitation does not match or is invalid", async () => {
      for (const result of ["mismatch", "invalid_invitation"]) {
        const { pool, calls } = fakePool([register, ["auth_verify_email_by_invitation", () => [{ result }]]]);
        const app = await authApp(pool);
        const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-up", payload: { ...signUpBody, invitationToken } });
        expect(response.statusCode).toBe(201);
        expect(response.json()).toMatchObject({ user: { emailVerified: false } });
        expect(calls.some((call) => call.sql === "COMMIT")).toBe(true);
        await app.close();
      }
    });

    it("keeps the sign-up when the proof call itself raises", async () => {
      const { pool, calls } = fakePool([register, ["auth_verify_email_by_invitation", () => dbError("22023")]]);
      const app = await authApp(pool);
      const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-up", payload: { ...signUpBody, invitationToken } });
      expect(response.statusCode).toBe(201);
      expect(response.json()).toMatchObject({ user: { emailVerified: false } });
      expect(calls.map((call) => call.sql)).toContain("ROLLBACK TO SAVEPOINT invitation_proof");
      expect(calls.map((call) => call.sql)).toContain("COMMIT");
      await app.close();
    });

    it("makes no proof call without a token and rejects malformed tokens and unknown keys", async () => {
      const { pool, calls } = fakePool([register]);
      const app = await authApp(pool);
      const plain = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-up", payload: signUpBody });
      expect(plain.statusCode).toBe(201);
      expect(plain.json()).toMatchObject({ user: { emailVerified: false } });
      expect(calls.some((call) => call.sql.includes("auth_verify_email_by_invitation"))).toBe(false);
      for (const payload of [{ ...signUpBody, invitationToken: "AB".repeat(32) }, { ...signUpBody, invitationToken: "ab" }, { ...signUpBody, extra: 1 }]) {
        expect((await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-up", payload })).statusCode).toBe(400);
      }
      await app.close();
    });

    it("rolls back and answers 409 for a duplicate email", async () => {
      const { pool, calls } = fakePool([["auth_register_password", () => dbError("23505", "user_emails_normalized_email_key")]]);
      const app = await authApp(pool);
      const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-up", payload: { ...signUpBody, invitationToken } });
      expect(response.statusCode).toBe(409);
      expect(calls.map((call) => call.sql)).toContain("ROLLBACK");
      await app.close();
    });
  });

  it("returns the same 401 for unknown emails and wrong passwords", async () => {
    const hash = await hashPassword("the-right-password");
    const app = await authApp(fakePool([
      ["auth_password_login", (_sql, params) => (params[0] === "known@example.com" ? [{ user_id: principalRow.user_id, password_hash: hash, status: "active" }] : [])],
    ]).pool);
    for (const email of ["unknown@example.com", "known@example.com"]) {
      const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-in", payload: { email, password: "a-wrong-password" } });
      expect(response.statusCode).toBe(401);
      expect(response.json()).toMatchObject({ code: "invalid_credentials" });
    }
    await app.close();
  });

  it("refuses sign-in without a cookie when the database cannot start the session", async () => {
    const hash = await hashPassword("the-right-password");
    const app = await authApp(fakePool([
      ["auth_password_login", () => [{ user_id: principalRow.user_id, password_hash: hash, status: "active" }]],
      ["auth_start_session", () => []],
    ]).pool);
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/password/sign-in", payload: { email: "known@example.com", password: "the-right-password" } });
    expect(response.statusCode).toBe(401);
    expect(response.headers["set-cookie"]).toBeUndefined();
    await app.close();
  });

  it("revokes the presented session and issues a new one on sign-in", async () => {
    const hash = await hashPassword("the-right-password");
    const { pool, calls } = fakePool([
      ["auth_password_login", () => [{ user_id: principalRow.user_id, password_hash: hash, status: "active" }]],
      ["auth_start_session", () => [principalRow]],
    ]);
    const app = await authApp(pool);
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/password/sign-in",
      payload: { email: "known@example.com", password: "the-right-password" },
      headers: { cookie: "spark_session=previous-token" },
    });
    expect(response.statusCode).toBe(200);
    expect(String(response.headers["set-cookie"])).toMatch(/^spark_session=[0-9a-f]{64};/);
    const revoke = calls.find((call) => call.sql.includes("auth_revoke_session"));
    expect(revoke?.params[0]).toEqual(createHash("sha256").update("previous-token").digest());
    await app.close();
  });

  it("exposes no runtime routes and no CORS", async () => {
    const app = await authApp(fakePool().pool);
    expect((await app.inject({ method: "GET", url: "/api/v1/me" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/v1/admin/overview" })).statusCode).toBe(404);
    const preflight = await app.inject({ method: "OPTIONS", url: "/api/v1/auth/password/sign-in", headers: { origin: "http://localhost:3000", "access-control-request-method": "POST" } });
    expect(preflight.headers["access-control-allow-origin"]).toBeUndefined();
    await app.close();
  });
});
