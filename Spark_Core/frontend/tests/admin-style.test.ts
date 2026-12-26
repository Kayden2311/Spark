import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const css = readFileSync(path.resolve(__dirname, "../src/app/admin/admin.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
const tokens = /\.admShell,\s*\.admCentered,\s*\.admToasts\s*\{([\s\S]*?)\n\}/u.exec(css)?.[1] ?? "";
// The tones hold their hex values, because the charts need them too (TONE_DOT).
const rules = css.replace(tokens, "").replace(/^\.admTone-\w+ \{[^}]*\}$/gmu, "");
const COLOUR = /#[0-9a-f]{3,8}\b|rgba?\(/giu;

it("takes every colour from the member app", () => {
  expect(tokens).toContain("--adm-accent: var(--sp-accent)");
  expect(tokens.match(COLOUR)).toBeNull();
  expect(rules.match(COLOUR)).toBeNull();
});

it("uses the member app's three radii", () => {
  const values = [...rules.matchAll(/border-radius:\s*([^;}]+)/gu)].flatMap(([, value]) => value!.trim().split(/\s+/u));
  const allowed = /^(var\(--sp-(r[123]|mark)\)|50%|0|inherit)$/u;
  expect([...new Set(values.filter((value) => !allowed.test(value)))]).toEqual([]);
});

it("uses only the type steps and no uppercase labels", () => {
  const sizes = [...rules.matchAll(/font-size:\s*([^;}]+)/gu)].map(([, value]) => value!.replace("!important", "").trim());
  expect([...new Set(sizes.filter((size) => !/^(var\(--adm-text-\w+\)|inherit)$/u.test(size)))]).toEqual([]);
  expect(rules).not.toMatch(/text-transform:\s*uppercase/u);
});

it("has no decorative gradient or glow", () => {
  const gradients = [...rules.matchAll(/([^{}]+)\{[^{}]*(?:linear|radial)-gradient/gu)].map(([, selector]) => selector!.trim());
  expect(gradients).toEqual([".admSkeleton"]);
  expect(css).not.toMatch(/--adm-glow|admBackdrop|admGlow/u);
});
