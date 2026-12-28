import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { InsightQuery } from "../src/app/w/_components/insights/shared";
import type { InsightSummary } from "../src/app/w/_lib/insights";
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
