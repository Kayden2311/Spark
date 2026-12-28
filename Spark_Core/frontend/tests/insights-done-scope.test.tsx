import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { InsightQuery } from "../src/app/w/_components/insights/shared";
import type { InsightSummary } from "../src/app/w/_lib/insights";
import { KpiStrip } from "../src/app/w/[slug]/p/[key]/insights/summary-cards";

function summaryWith(plan: InsightSummary["plan"]): InsightQuery<InsightSummary> {
  return {
    data: {
      unit: "points",
      total: 30,
      done: 12,
      open: 18,
      donePercent: 40,
      unestimatedCount: 0,
      openCount: 0,
      plan,
      forecast: { ratePerDay: 0, date: null },
      overdue: { count: 0, items: [] },
      periods: [],
    },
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

describe("KpiStrip Done scope", () => {
  it("names the active sprint in the Done tile when plan.kind is sprint", () => {
    render(
      <KpiStrip
        summary={summaryWith({
          kind: "sprint",
          label: "Sprint 4",
          start: "2026-10-19",
          end: "2026-11-01",
          planPercent: 55,
          status: "at_risk",
        })}
      />,
    );

    const done = tileNamed("Done");
    expect(done).toHaveTextContent("40%");
    expect(done).toHaveTextContent("12 of 30 points");
    expect(done).toHaveTextContent("Sprint 4");
  });

  it("omits the plan label from the Done tile when plan.kind is project", () => {
    render(
      <KpiStrip
        summary={summaryWith({
          kind: "project",
          label: "Project window",
          start: "2026-10-01",
          end: "2026-12-01",
          planPercent: 50,
          status: "on_track",
        })}
      />,
    );

    const done = tileNamed("Done");
    expect(done).toHaveTextContent("40%");
    expect(done).toHaveTextContent("12 of 30 points");
    expect(done).not.toHaveTextContent("Project window");
    expect(tileNamed("Plan")).toHaveTextContent("Project window");
  });

  it("omits any plan note from the Done tile when there is no plan", () => {
    render(
      <KpiStrip
        summary={summaryWith({
          kind: null,
          label: null,
          start: null,
          end: null,
          planPercent: null,
          status: "no_plan",
        })}
      />,
    );

    const done = tileNamed("Done");
    expect(done).toHaveTextContent("40%");
    expect(done).toHaveTextContent("12 of 30 points");
    expect(done.textContent).toBe("Done40%12 of 30 points");
  });

  it("omits the sprint note when plan.kind is sprint without a label", () => {
    render(
      <KpiStrip
        summary={summaryWith({
          kind: "sprint",
          label: null,
          start: "2026-10-19",
          end: "2026-11-01",
          planPercent: 55,
          status: "at_risk",
        })}
      />,
    );

    const done = tileNamed("Done");
    expect(done.textContent).toBe("Done40%12 of 30 points");
  });
});
