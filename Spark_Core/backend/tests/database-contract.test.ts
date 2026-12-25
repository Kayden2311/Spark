import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { readMigrations } from "../scripts/database-support.js";
import { STAFF_INPUT_ERRORS } from "../src/routes/admin/guard.js";
import { WRITE_OUTCOMES } from "../src/routes/outcomes.js";
import { MEMBER_INPUT_ERRORS } from "../src/routes/workspace/guard.js";

const MIGRATIONS = new URL("../drizzle/", import.meta.url);
const ROUTES = new URL("../src/routes/", import.meta.url);

/** The current body of every spark function: migrations run in file order and the last definition wins. */
function currentFunctions(): Map<string, string> {
  const bodies = new Map<string, string>();
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(file, MIGRATIONS), "utf8");
    const definition = /DROP FUNCTION (?:IF EXISTS )?spark\.(\w+)|CREATE (?:OR REPLACE )?FUNCTION spark\.(\w+)\s*\([\s\S]*?\bAS (\$\w*\$)([\s\S]*?)\3/gu;
    for (const [, dropped, name, , body] of sql.matchAll(definition)) {
      if (dropped) bodies.delete(dropped);
      else if (name && body !== undefined) bodies.set(name, body.replace(/--[^\n]*/gu, ""));
    }
  }
  return bodies;
}

/** The text up to the first comma that is not inside parentheses or quotes: the first column of a SELECT. */
function firstColumn(select: string): string {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < select.length; i += 1) {
    const char = select[i];
    if (char === "'") quoted = !quoted;
    else if (quoted) continue;
    else if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (char === "," && depth === 0) return select.slice(0, i);
  }
  return select;
}

/** The answers in one function body, or null when the function does not answer with a word. */
function outcomesIn(body: string): string[] | null {
  const returned = [...body.matchAll(/\bRETURN\s+(QUERY\s+SELECT\s+)?([^;]+);/gu)].map(([, query, value]) => (query ? firstColumn(value ?? "") : (value ?? "")));
  if (!returned.some((value) => /^(?:'[a-z_]+'|CASE\b)/u.test(value.trim()))) return null;
  // A value without a word in it stays as it is written, so the comparison fails and names it.
  const words = (value: string) => [...value.matchAll(/'([a-z_]+)'/gu)].map(([, word]) => word ?? "");
  return [...new Set(returned.flatMap((value) => (words(value).length > 0 ? words(value) : [value])))].sort();
}

const functions = currentFunctions();
const functionsNamedIn = (text: string) => [...text.matchAll(/\bspark\.(\w+)\s*\(/gu)].map(([, name]) => name ?? "").filter((name) => functions.has(name));

/** Messages about invalid input that can come out of the database functions these route folders call, directly or through a helper. */
function inputErrorsBehind(folders: string[]): string[] {
  const reached = new Set<string>();
  const visit = (name: string) => {
    if (reached.has(name)) return;
    reached.add(name);
    functionsNamedIn(functions.get(name) ?? "").forEach(visit);
  };
  for (const folder of folders) {
    const url = new URL(`${folder}/`, ROUTES);
    for (const file of readdirSync(url)) functionsNamedIn(readFileSync(new URL(file, url), "utf8")).forEach(visit);
  }
  const messages = [...reached].flatMap((name) => [...(functions.get(name) ?? "").matchAll(/'(Invalid [^'%]+|A reason of [^'%]+)'/gu)].map(([, message]) => message ?? ""));
  return [...new Set(messages)].sort();
}

const writing = [...functions].filter(([name]) => /^(?:ws|staff)_/u.test(name));

it("knows every answer the writing functions can give", () => {
  const inDatabase = Object.fromEntries(writing.flatMap(([name, body]) => {
    const outcomes = outcomesIn(body);
    return outcomes ? [[name, outcomes]] : [];
  }));
  const inApi = Object.fromEntries(Object.entries(WRITE_OUTCOMES).map(([name, outcomes]) => [name, [...outcomes].sort()]));
  expect(inApi).toEqual(inDatabase);
});

it("passes on exactly the messages about invalid input that the database can raise", () => {
  expect([...MEMBER_INPUT_ERRORS].sort()).toEqual(inputErrorsBehind(["workspace", "communities"]));
  expect([...STAFF_INPUT_ERRORS].sort()).toEqual(inputErrorsBehind(["admin"]));
});

it("reads the answer of every writing function through answers()", () => {
  const files = readdirSync(ROUTES, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"));
  const missing = files.flatMap((file) => {
    const text = readFileSync(new URL(file, ROUTES), "utf8");
    return [...new Set(functionsNamedIn(text))].filter((name) => name in WRITE_OUTCOMES && !text.includes(`answers("${name}"`)).map((name) => `${file}: ${name}`);
  });
  expect(missing).toEqual([]);
});

it("refuses a migration that is not newer than the one before it", () => {
  const folder = mkdtempSync(join(tmpdir(), "spark-journal-test-"));
  try {
    cpSync(fileURLToPath(MIGRATIONS), folder, { recursive: true });
    const file = join(folder, "meta/_journal.json");
    const journal = JSON.parse(readFileSync(file, "utf8")) as { entries: { when: number }[] };
    expect(readMigrations(folder)).toHaveLength(journal.entries.length);
    journal.entries.at(-1)!.when = journal.entries.at(-2)!.when;
    writeFileSync(file, JSON.stringify(journal));
    expect(() => readMigrations(folder)).toThrow("is not newer than the one before it");
  } finally { rmSync(folder, { recursive: true }); }
});
