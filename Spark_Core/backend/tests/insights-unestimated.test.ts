import { describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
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
