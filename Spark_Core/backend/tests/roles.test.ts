import { describe, expect, it } from "vitest";

import { assertLoginRole, assertRuntimeRole, assertWorkerRole } from "../src/infrastructure/database/roles.js";
import { fakePool } from "./fake-pool.js";

const base = { role: "spark_auth", superuser: false, bypass_rls: false, memberships: 0 };

function probe(row: Record<string, unknown> | undefined) {
  return fakePool([["pg_roles", () => (row ? [row] : [])]]).pool;
}

describe("login role probe", () => {
  it("accepts a least-privilege login role", async () => {
    await expect(assertLoginRole(probe({ ...base, reads_users: false }))).resolves.toBeUndefined();
  });

  it.each([
    ["superuser", { superuser: true }],
    ["RLS bypass", { bypass_rls: true }],
    ["role memberships", { memberships: 1 }],
    ["application table access", { reads_users: true }],
  ])("rejects %s", async (_name, override) => {
    await expect(assertLoginRole(probe({ ...base, reads_users: false, ...override }))).rejects.toThrow("too privileged");
  });

  it("fails closed when the Spark schema is not visible", async () => {
    await expect(assertLoginRole(probe({ ...base, reads_users: null }))).rejects.toThrow("not connected to the Spark database");
  });
});

describe("runtime role probe", () => {
  it("accepts a runtime role that cannot create sessions", async () => {
    await expect(assertRuntimeRole(probe({ ...base, role: "spark_app", starts_sessions: false }))).resolves.toBeUndefined();
  });

  it("rejects a runtime role holding login power directly or through membership", async () => {
    await expect(assertRuntimeRole(probe({ ...base, role: "spark_app", starts_sessions: true }))).rejects.toThrow("must not be able to create sessions");
    await expect(assertRuntimeRole(probe({ ...base, role: "spark_app", starts_sessions: false, memberships: 1 }))).rejects.toThrow("must not be able to create sessions");
  });

  it("probes all nineteen credential functions, the invitation proof and the OAuth functions included", async () => {
    const { pool, calls } = fakePool([["pg_roles", () => [{ ...base, role: "spark_app", starts_sessions: false }]]]);
    await assertRuntimeRole(pool);
    const sql = calls[0]?.sql ?? "";
    expect(sql).toContain("spark.auth_verify_email_by_invitation(bytea,bytea)");
    expect(sql).toContain("spark.auth_oauth_sign_in(text,text,text,text,boolean,text,text,bytea,timestamptz,text)");
    expect(sql).toContain("spark.auth_has_password(bytea)");
    expect(sql).toContain("HAVING count(f.oid) = 19");
    expect(sql.match(/to_regprocedure\('spark\.auth_/gu)).toHaveLength(19);
  });

  it("fails closed against an unmigrated database", async () => {
    await expect(assertRuntimeRole(probe({ ...base, role: "spark_app", starts_sessions: null }))).rejects.toThrow("not connected to a migrated");
  });
});

describe("worker role probe", () => {
  const worker = { ...base, role: "spark_worker", reads_users: false, claims_outbox: true };

  it("accepts a least-privilege worker role", async () => {
    await expect(assertWorkerRole(probe(worker))).resolves.toBeUndefined();
  });

  it.each([
    ["superuser", { superuser: true }],
    ["RLS bypass", { bypass_rls: true }],
    ["role memberships", { memberships: 1 }],
    ["application table access", { reads_users: true }],
  ])("rejects %s", async (_name, override) => {
    await expect(assertWorkerRole(probe({ ...worker, ...override }))).rejects.toThrow("too privileged");
  });

  it("fails closed when the Spark schema or the worker functions are not visible", async () => {
    await expect(assertWorkerRole(probe({ ...worker, reads_users: null }))).rejects.toThrow("not connected to the Spark database");
    await expect(assertWorkerRole(probe({ ...worker, claims_outbox: false }))).rejects.toThrow("cannot claim outbox events or account emails");
  });

  it("probes the outbox and the three account-email functions, all of which must exist and be executable", async () => {
    const { pool, calls } = fakePool([["pg_roles", () => [worker]]]);
    await assertWorkerRole(pool);
    const sql = calls[0]?.sql ?? "";
    expect(sql).toContain("spark.worker_claim_outbox(uuid,integer,integer)");
    expect(sql).toContain("spark.worker_claim_account_emails(uuid,integer,integer)");
    expect(sql).toContain("spark.worker_issue_account_token(uuid,uuid,bytea)");
    expect(sql).toContain("spark.worker_settle_account_email(uuid,uuid,text,text,timestamptz)");
    expect(sql).toContain("HAVING count(f.oid) = 4");
  });
});
