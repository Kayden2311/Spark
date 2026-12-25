import { afterEach, describe, expect, it, vi } from "vitest";

import { apiOrigin } from "../src/app/_lib/api-origin";

describe("apiOrigin", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["http://127.0.0.1:4010", "http://127.0.0.1:4010"],
    ["http://127.0.0.1:4010/", "http://127.0.0.1:4010"],
    ["", "http://127.0.0.1:4000"],
    [undefined, "http://127.0.0.1:4000"],
  ])("reads %j as %s", (value, origin) => {
    vi.stubEnv("SPARK_API_ORIGIN", value);
    expect(apiOrigin()).toBe(origin);
  });
});
