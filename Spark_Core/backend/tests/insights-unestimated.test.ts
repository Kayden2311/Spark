import { describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createMemorySender } from "../src/modules/email/memory-sender.js";
import { weeklyDigestEmail } from "../src/modules/email/templates/weekly-digest.js";
import type { WeeklyDigestEmailInput } from "../src/modules/email/templates/weekly-digest.js";
import { weeklyDigestJob } from "../src/modules/jobs/weekly-digest.js";
import { addDays, todayUtc } from "../src/modules/work/domain/metrics.js";
import { fakePool, principalRow, type QueryHandler } from "./fake-pool.js";

const config = loadConfig({ NODE_ENV: "test" });
const cookie = `spark_session=${"b".repeat(64)}`;
const tenantId = "1d4f5e2a-3b6c-4d7e-8f90-a1b2c3d4e5f6";
const projectId = "3d4f5e2a-3b6c-4d7e-8f90-a1b2c3d4e5f6";
const periodId = "ad4f5e2a-3b6c-4d7e-8f90-a1b2c3d4e5f6";

const today = () => todayUtc(new Date());
const summaryUrl = `/api/v1/projects/${projectId}/insights/summary`;

const projectRow = (over: object = {}) => ({
  id: projectId,
  tenant_id: tenantId,
  key: "WEB",
  methodology: "kanban",
  start_date: addDays(today(), -9),
  target_date: addDays(today(), 10),
  ...over,
});

const aggregate = (rows: Array<{ points: string | null; is_done: boolean }>) => ({
  total_count: String(rows.length),
  done_count: String(rows.filter((r) => r.is_done).length),
  estimated_count: String(rows.filter((r) => r.points !== null).length),
  total_points: String(rows.reduce((sum, r) => sum + Number(r.points ?? 0), 0)),
  done_points: String(rows.filter((r) => r.is_done).reduce((sum, r) => sum + Number(r.points ?? 0), 0)),
});

async function getSummary(handlers: Array<[string, QueryHandler]>) {
  const { pool } = fakePool([
    ["auth_session_principal", () => [principalRow]],
    ["FROM spark.project_methodology_periods mp", () => [{ id: periodId, methodology: "kanban", started_at: new Date("2026-01-03T08:00:00Z"), ended_at: null }]],
    ["AS overdue_total", () => []],
    ...handlers,
  ]);
  const app = await buildApp({ config, pool, rateLimit: false, logger: false });
  try {
    return await app.inject({ method: "GET", url: summaryUrl, headers: { cookie } });
  } finally {
    await app.close();
  }
}

const flowWith = (completed: number, completedPoints: string): [string, QueryHandler] => [
  "spark.insight_flow(",
  () => Array.from({ length: 14 }, (_, i) => ({ day: addDays(today(), i - 13), completed, completed_points: completedPoints })),
];

const eightDoneTwoUnpointedOpen = [
  ...Array.from({ length: 8 }, () => ({ points: "2.5", is_done: true })),
  { points: null, is_done: false },
  { points: null, is_done: false },
];

describe("project insights summary unestimated and open tasks", () => {
  it("reports unestimated and open task counts and gives no forecast when open tasks lack points", async () => {
    const response = await getSummary([
      ["FROM spark.projects p WHERE", () => [projectRow()]],
      ["AS total_count", () => [aggregate(eightDoneTwoUnpointedOpen)]],
      flowWith(1, "1"),
    ]);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      unit: "points",
      total: 20,
      done: 20,
      open: 0,
      donePercent: 100,
      unestimatedCount: 2,
      openCount: 2,
      forecast: { ratePerDay: 1, date: null },
    });
  });

  it("keeps the same unestimated and open counts for the active sprint in scrum", async () => {
    const response = await getSummary([
      ["FROM spark.projects p WHERE", () => [projectRow({ methodology: "scrum" })]],
      ["FROM spark.sprints s WHERE", () => [{ id: "sp1", name: "Sprint 4", starts_on: addDays(today(), -4), ends_on: addDays(today(), 5) }]],
      ["AS total_count", () => [aggregate(eightDoneTwoUnpointedOpen)]],
      flowWith(0, "0"),
    ]);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      unit: "points",
      total: 20,
      done: 20,
      open: 0,
      donePercent: 100,
      unestimatedCount: 2,
      openCount: 2,
      plan: { kind: "sprint", label: "Sprint 4" },
      forecast: { ratePerDay: 0, date: null },
    });
  });

  it("gives no forecast when zero points remain because open tasks carry 0 points", async () => {
    const rows = [
      ...Array.from({ length: 8 }, () => ({ points: "2.5", is_done: true })),
      { points: "0", is_done: false },
      { points: "0", is_done: false },
    ];
    const response = await getSummary([
      ["FROM spark.projects p WHERE", () => [projectRow()]],
      ["AS total_count", () => [aggregate(rows)]],
      flowWith(1, "2"),
    ]);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      unit: "points",
      open: 0,
      unestimatedCount: 0,
      openCount: 2,
      forecast: { ratePerDay: 2, date: null },
    });
  });

  it("returns unestimatedCount and openCount in count mode below the 80% threshold", async () => {
    const rows = [
      ...Array.from({ length: 7 }, () => ({ points: "2", is_done: true })),
      { points: null, is_done: false },
      { points: null, is_done: false },
      { points: null, is_done: false },
    ];
    const response = await getSummary([
      ["FROM spark.projects p WHERE", () => [projectRow()]],
      ["AS total_count", () => [aggregate(rows)]],
      flowWith(1, "2"),
    ]);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      unit: "count",
      total: 10,
      done: 7,
      open: 3,
      donePercent: 70,
      unestimatedCount: 3,
      openCount: 3,
      forecast: { ratePerDay: 1, date: addDays(today(), 3) },
    });
  });

  it("still forecasts today when every task in scope is done", async () => {
    const rows = Array.from({ length: 10 }, () => ({ points: "2", is_done: true }));
    const response = await getSummary([
      ["FROM spark.projects p WHERE", () => [projectRow()]],
      ["AS total_count", () => [aggregate(rows)]],
      flowWith(0, "0"),
    ]);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      unit: "points",
      total: 20,
      done: 20,
      open: 0,
      donePercent: 100,
      unestimatedCount: 0,
      openCount: 0,
      forecast: { ratePerDay: 0, date: today() },
    });
  });
});

describe("workspace insights unestimated tasks", () => {
  const workspaceId = "2d4f5e2a-3b6c-4d7e-8f90-a1b2c3d4e5f6";
  const url = `/api/v1/workspaces/${workspaceId}/insights?days=30`;
  const sprintId = "5d4f5e2a-3b6c-4d7e-8f90-a1b2c3d4e5f6";

  async function getWorkspaceInsights(projects: object[]) {
    const { pool } = fakePool([
      ["auth_session_principal", () => [principalRow]],
      ["FROM spark.workspaces w", () => [{ id: workspaceId }]],
      ["p.archived_at IS NULL", () => projects],
      ["spark.ws_list_members(", () => []],
      ["spark.insight_members(", () => []],
      ["FROM generate_series", () => []],
      ["ORDER BY i.due_date, p.key", () => []],
    ]);
    const app = await buildApp({ config, pool, rateLimit: false, logger: false });
    try {
      return await app.inject({ method: "GET", url, headers: { cookie } });
    } finally {
      await app.close();
    }
  }

  it("reports unestimatedCount per project in the same scope as donePercent without changing donePercent or open", async () => {
    const scrumRows = [
      ...Array.from({ length: 4 }, () => ({ points: "5", is_done: true })),
      { points: null, is_done: false },
    ];
    const countRows = [
      { points: null, is_done: true },
      { points: null, is_done: false },
    ];
    const response = await getWorkspaceInsights([
      {
        id: projectId,
        key: "WEB",
        name: "Web",
        methodology: "scrum",
        start_date: null,
        target_date: null,
        sprint_id: sprintId,
        sprint_name: "Sprint 4",
        sprint_starts_on: addDays(today(), -4),
        sprint_ends_on: addDays(today(), 5),
        ...aggregate(scrumRows),
        open_count: "3",
        overdue_count: "0",
      },
      {
        id: "4d4f5e2a-3b6c-4d7e-8f90-a1b2c3d4e5f6",
        key: "OPS",
        name: "Ops",
        methodology: "kanban",
        start_date: null,
        target_date: null,
        sprint_id: null,
        sprint_name: null,
        sprint_starts_on: null,
        sprint_ends_on: null,
        ...aggregate(countRows),
        open_count: "1",
        overdue_count: "0",
      },
    ]);

    expect(response.statusCode).toBe(200);
    expect(response.json().projects).toEqual([
      expect.objectContaining({
        key: "WEB",
        unit: "points",
        donePercent: 100,
        open: 3,
        unestimatedCount: 1,
      }),
      expect.objectContaining({
        key: "OPS",
        unit: "count",
        donePercent: 50,
        open: 1,
        unestimatedCount: 2,
      }),
    ]);
  });
});

describe("weekly digest unestimated tasks", () => {
  const digestId = "0b6c2f4e-0000-4000-8000-0000000000d1";
  const tenant = "9d1c7c62-2f62-4f8e-9a3c-5d3f1f0a9e11";

  const digestEmailBase: WeeklyDigestEmailInput = {
    recipientName: "Bob",
    workspaceName: "Acme",
    workspaceUrl: "http://localhost:3000/w/acme",
    weekOf: "2026-10-26",
    projects: [],
    members: [],
    atRisk: [],
    overdue: [],
    atRiskTotal: 0,
    overdueTotal: 0,
    preferencesUrl: "http://localhost:3000/settings/notifications",
  };

  function digestRow(over: Record<string, unknown>) {
    return {
      status: "pending",
      email: "bob@example.com",
      recipient_name: "Bob",
      workspace_name: "Acme",
      workspace_slug: "acme",
      section: "project",
      project_key: "WEB",
      project_name: "Website",
      methodology: "kanban",
      label: null,
      value: null,
      extra: null,
      ...over,
    };
  }

  function runDigest(rows: Array<Record<string, unknown>>) {
    const memory = createMemorySender();
    const { pool, calls } = fakePool([
      ["worker_claim_scheduled_emails", () => [{ id: digestId, user_id: "u1", tenant_id: tenant, job: "weekly_digest", period: "2026-10-26", attempts: 1, lock_token: "t1" }]],
      ["worker_weekly_digest_email", () => rows],
      ["worker_settle_scheduled_email", () => [{ done: true }]],
    ]);
    return { memory, calls, run: () => weeklyDigestJob.run({ pool, sender: memory, appBaseUrl: "http://localhost:3000", now: () => new Date("2026-10-26T09:00:00Z") }) };
  }

  it("notes tasks without points in points mode and omits the note in count mode or when zero", () => {
    const { text, html } = weeklyDigestEmail({
      ...digestEmailBase,
      projects: [
        { key: "ONE", name: "One", methodology: "kanban", unit: "points", unestimatedCount: 1, donePercent: 100, planPercent: null, status: "no_plan", label: null } as WeeklyDigestEmailInput["projects"][number],
        { key: "TWO", name: "Two", methodology: "scrum", unit: "points", unestimatedCount: 2, donePercent: 100, planPercent: 50, status: "on_track", label: "Sprint 4" } as WeeklyDigestEmailInput["projects"][number],
        { key: "ALL", name: "All", methodology: "kanban", unit: "points", unestimatedCount: 0, donePercent: 100, planPercent: null, status: "no_plan", label: null } as WeeklyDigestEmailInput["projects"][number],
        { key: "CNT", name: "Cnt", methodology: "kanban", unit: "count", unestimatedCount: 3, donePercent: 50, planPercent: null, status: "no_plan", label: null } as WeeklyDigestEmailInput["projects"][number],
      ],
    });

    for (const part of [text, html]) {
      expect(part).toContain("ONE One - 100% done (1 task without points), no plan window");
      expect(part).toContain("TWO Two - 100% done (2 tasks without points), 50% of the plan elapsed (Sprint 4): On track");
      expect(part).toContain("ALL All - 100% done, no plan window");
      expect(part).toContain("CNT Cnt - 50% done, no plan window");
    }
  });

  it("passes unestimatedCount from worker_weekly_digest_email to the email without altering donePercent", async () => {
    const { memory, run } = runDigest([
      digestRow({ project_key: "PTC", project_name: "Points Check", extra: { done: 20, total: 20, unit: "points", unestimatedCount: 1, windowStart: null, windowEnd: null, activeSprintName: null } }),
      digestRow({ project_key: "TWO", project_name: "Two Missing", extra: { done: 20, total: 20, unit: "points", unestimatedCount: 2, windowStart: "2026-10-19", windowEnd: "2026-11-01", activeSprintName: null } }),
      digestRow({ project_key: "CNT", project_name: "Count Check", extra: { done: 1, total: 2, unit: "count", unestimatedCount: 2, windowStart: null, windowEnd: null, activeSprintName: null } }),
    ]);

    expect(await run()).toEqual({ claimed: 1, sent: 1, skipped: 0, failed: 0, leaseLost: 0 });
    const text = memory.sent[0]!.text;
    expect(text).toContain("PTC Points Check - 100% done (1 task without points), no plan window");
    expect(text).toContain("TWO Two Missing - 100% done (2 tasks without points),");
    expect(text).toContain("CNT Count Check - 50% done, no plan window");
  });

  it("rejects an invalid unestimatedCount payload instead of ignoring it", async () => {
    const { memory, calls, run } = runDigest([
      digestRow({ project_key: "BAD", project_name: "Bad", extra: { done: 20, total: 20, unit: "points", unestimatedCount: -1, windowStart: null, windowEnd: null, activeSprintName: null } }),
    ]);

    expect(await run()).toMatchObject({ failed: 1, sent: 0 });
    expect(memory.sent).toEqual([]);
    expect(calls.find((c) => c.sql.includes("worker_settle_scheduled_email"))?.params.slice(2, 4)).toEqual(["retry", "invalid_payload"]);
  });
});
