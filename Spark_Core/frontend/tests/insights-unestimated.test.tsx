import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("../src/app/w/[slug]/workspace-context", () => ({
  useWorkspace: () => ({ workspace: { id: "w1", slug: "northstar-labs", name: "Northstar Labs", role: "member" } }),
}));

import type { InsightQuery } from "../src/app/w/_components/insights/shared";
import type { InsightSummary } from "../src/app/w/_lib/insights";
import WorkspaceInsightsPage from "../src/app/w/[slug]/insights/page";
import { KpiStrip, PlanVsDone } from "../src/app/w/[slug]/p/[key]/insights/summary-cards";

function summaryQuery(overrides: Partial<InsightSummary> & Record<string, unknown> = {}): InsightQuery<InsightSummary> {
  return {
    data: {
      unit: "points",
      total: 20,
      done: 20,
      open: 0,
      donePercent: 100,
      unestimatedCount: 2,
      openCount: 2,
      plan: {
        kind: "project",
        label: "Project window",
        start: "2026-10-01",
        end: "2026-10-20",
        planPercent: 50,
        status: "on_track",
      },
      forecast: { ratePerDay: 1, date: null },
      overdue: { count: 0, items: [] },
      periods: [],
      ...overrides,
    } as InsightSummary,
    loading: false,
    error: null,
    errorCode: null,
    reload: vi.fn(),
  };
}

function tileNamed(label: string): HTMLElement {
  const strip = screen.getByRole("list", { name: "Key numbers" });
  const tile = within(strip)
    .getAllByRole("listitem")
    .find((item) => item.querySelector(".wsInsightsKpiLabel")?.textContent === label);
  if (!tile) throw new Error(`Missing KPI tile: ${label}`);
  return tile;
}

describe("Insights unestimated task callouts", () => {
  it("notes tasks without points on Done and Plan vs done when scoring in points", () => {
    const query = summaryQuery();
    render(
      <>
        <KpiStrip summary={query} />
        <PlanVsDone summary={query} />
      </>,
    );

    const done = tileNamed("Done");
    expect(done).toHaveTextContent("100%");
    expect(done).toHaveTextContent("20 of 20 points");
    expect(done).toHaveTextContent("2 tasks without points");

    const planVsDone = screen.getByRole("region", { name: "Plan vs done" });
    expect(planVsDone).toHaveTextContent("2 tasks without points");

    expect(tileNamed("Forecast")).toHaveTextContent("No forecast yet");
  });

  it("uses singular wording for 1 task without points", () => {
    const query = summaryQuery({ unestimatedCount: 1, openCount: 1 });
    render(
      <>
        <KpiStrip summary={query} />
        <PlanVsDone summary={query} />
      </>,
    );

    expect(tileNamed("Done")).toHaveTextContent("1 task without points");
    expect(screen.getByRole("region", { name: "Plan vs done" })).toHaveTextContent("1 task without points");
  });

  it("keeps the sprint label alongside the unestimated note", () => {
    const query = summaryQuery({
      plan: {
        kind: "sprint",
        label: "Sprint 4",
        start: "2026-10-19",
        end: "2026-11-01",
        planPercent: 50,
        status: "on_track",
      },
    });
    render(
      <>
        <KpiStrip summary={query} />
        <PlanVsDone summary={query} />
      </>,
    );

    const done = tileNamed("Done");
    expect(done).toHaveTextContent("2 tasks without points");
    expect(done).toHaveTextContent("Sprint 4 only");

    const planVsDone = screen.getByRole("region", { name: "Plan vs done" });
    expect(planVsDone).toHaveTextContent("2 tasks without points");
    expect(planVsDone).toHaveTextContent("Sprint 4");
  });

  it("omits the note when scoring in points and every task has points", () => {
    const query = summaryQuery({ unestimatedCount: 0, openCount: 0 });
    render(
      <>
        <KpiStrip summary={query} />
        <PlanVsDone summary={query} />
      </>,
    );

    expect(tileNamed("Done")).not.toHaveTextContent("without points");
    expect(screen.getByRole("region", { name: "Plan vs done" })).not.toHaveTextContent("without points");
  });

  it("omits the note when scoring by task count", () => {
    const query = summaryQuery({
      unit: "count",
      total: 10,
      done: 7,
      open: 3,
      donePercent: 70,
      unestimatedCount: 3,
      openCount: 3,
    });
    render(
      <>
        <KpiStrip summary={query} />
        <PlanVsDone summary={query} />
      </>,
    );

    expect(tileNamed("Done")).not.toHaveTextContent("without points");
    expect(screen.getByRole("region", { name: "Plan vs done" })).not.toHaveTextContent("without points");
  });
});

describe("Workspace insights unestimated task callouts", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubWorkspace(projects: Array<Record<string, unknown>>) {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      range: { from: "2026-09-27", to: "2026-10-26" },
      projects,
      members: [],
      calendar: [],
      overdue: [],
    }), { status: 200, headers: { "content-type": "application/json" } })));
  }

  it("notes tasks without points on points-scored cards and omits the note for count-scored or fully estimated cards", async () => {
    stubWorkspace([
      { id: "p1", key: "ONE", name: "One missing", methodology: "kanban", unit: "points", donePercent: 100, planPercent: null, status: "no_plan", open: 1, overdue: 0, unestimatedCount: 1 },
      { id: "p2", key: "TWO", name: "Two missing", methodology: "scrum", unit: "points", donePercent: 100, planPercent: 50, status: "on_track", open: 2, overdue: 0, unestimatedCount: 2 },
      { id: "p3", key: "ALL", name: "All estimated", methodology: "kanban", unit: "points", donePercent: 100, planPercent: null, status: "no_plan", open: 0, overdue: 0, unestimatedCount: 0 },
      { id: "p4", key: "CNT", name: "Count mode", methodology: "kanban", unit: "count", donePercent: 50, planPercent: null, status: "no_plan", open: 1, overdue: 0, unestimatedCount: 3 },
    ]);

    render(<WorkspaceInsightsPage />);
    const region = await screen.findByRole("region", { name: "Projects" });

    const one = await within(region).findByRole("link", { name: /One missing/ });
    expect(one).toHaveTextContent("100% of points done");
    expect(one).toHaveTextContent("1 task without points");

    const two = within(region).getByRole("link", { name: /Two missing/ });
    expect(two).toHaveTextContent("100% of points done");
    expect(two).toHaveTextContent("plan 50%");
    expect(two).toHaveTextContent("2 tasks without points");

    expect(within(region).getByRole("link", { name: /All estimated/ })).not.toHaveTextContent("without points");
    expect(within(region).getByRole("link", { name: /Count mode/ })).not.toHaveTextContent("without points");
  });
});
