import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { parseArgs } from "../../verify/env.mjs";

const LANE_SCRIPT_PATH = resolve(import.meta.dirname, "../../scripts/lane.mjs");

function acceptedLanesFromScript(): number[] {
  const source = readFileSync(LANE_SCRIPT_PATH, "utf8");
  const match = source.match(/lane\s*<\s*(\d+)\s*\|\|\s*lane\s*>\s*(\d+)/u);
  if (!match) throw new Error("Could not parse lane bounds from Spark_Core/scripts/lane.mjs");
  const min = Number(match[1]);
  const max = Number(match[2]);
  return Array.from({ length: max - min + 1 }, (_v, i) => min + i);
}

function acceptedLanesFromVerify(): number[] {
  const lanes: number[] = [];
  for (let lane = 1; lane <= 20; lane += 1) {
    try {
      parseArgs(["--lane", String(lane)]);
      lanes.push(lane);
    } catch {
      break;
    }
  }
  return lanes;
}

describe("worktree lane ports", () => {
  it("keeps scripts/lane.mjs and verify/env.mjs on the same lane range", () => {
    expect(acceptedLanesFromVerify()).toEqual(acceptedLanesFromScript());
  });

  it("refuses lane 9 because auth port 4190 is blocked by fetch", () => {
    expect(acceptedLanesFromScript()).not.toContain(9);
    expect(() => parseArgs(["--lane", "9"])).toThrow();
  });

  it("uses only ports that Node fetch allows for every valid lane", async () => {
    const lanes = acceptedLanesFromScript();
    expect(lanes.length).toBeGreaterThan(0);

    const badPorts: Array<{ lane: number; service: string; port: number; reason: string }> = [];
    for (const lane of lanes) {
      const ports: Array<[string, number]> = [
        ["web", 3000 + lane * 10],
        ["api", 4000 + lane * 10],
        ["auth", 4100 + lane * 10],
      ];
      for (const [service, port] of ports) {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(500) });
          await response.body?.cancel();
        } catch (error) {
          const causeMessage =
            error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
          if (/bad port/i.test(causeMessage) || /bad port/i.test(error instanceof Error ? error.message : "")) {
            badPorts.push({ lane, service, port, reason: causeMessage || String(error) });
          }
        }
      }
    }
    expect(badPorts).toEqual([]);
  });
});
