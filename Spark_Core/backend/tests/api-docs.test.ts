import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";

const REFERENCE = new URL("../../../Documents/architecture/api.md", import.meta.url);

/** Parameter names are not compared: only the shape of the path matters to a caller. */
const normalize = (path: string) => path.replace(/\{[^}]+\}/g, "{}");

it("documents exactly the endpoints the API serves", async () => {
  const app = await buildApp({ config: loadConfig({ NODE_ENV: "test" }), pool: {} as Pool, rateLimit: false, logger: false });
  await app.ready();
  const served = Object.entries(app.swagger().paths ?? {}).flatMap(([path, operations]) =>
    Object.keys(operations).map((method) => `${method.toUpperCase()} ${normalize(path.replace(/^\/api\/v1/, ""))}`),
  );
  await app.close();

  const rows = [...readFileSync(REFERENCE, "utf8").matchAll(/^\| `([A-Z]+ \/[^`]*)`/gm)].map((match) => normalize(match[1] ?? ""));
  expect(served.length).toBeGreaterThan(100);
  expect([...rows].sort()).toEqual([...served].sort());
});
