// Checks that the business documentation still matches the repository. Run from Spark_Core: pnpm check:docs
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const backend = join(root, "Spark_Core/backend");
const business = join(root, "Documents/business");
const dictionary = join(root, "CLAUDE.md");
const MAX_DICTIONARY_LINES = 200;

const problems = [];
const report = (file, message) => problems.push(`${relative(root, file).replaceAll("\\", "/")}: ${message}`);
const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const files = (dir, extension) =>
  readdirSync(dir, { recursive: true })
    .map((name) => join(dir, name))
    .filter((file) => extension.test(file) && statSync(file).isFile());

if (!existsSync(dictionary)) {
  console.error("CLAUDE.md is missing");
  process.exit(1);
}

const ruleFiles = files(business, /\.md$/);
const skills = files(join(root, ".claude/skills"), /spark-[\w-]+[\\/]SKILL\.md$/);
const markdown = [dictionary, join(root, "README.md"), join(root, "Spark_Core/README.md"), ...skills, ...files(join(root, "Documents"), /\.md$/)];

// 1. The dictionary stays short enough to be read in full, and leads to every rule file.
const lines = read(dictionary).trimEnd().split("\n").length;
if (lines > MAX_DICTIONARY_LINES) report(dictionary, `has ${lines} lines, the limit is ${MAX_DICTIONARY_LINES}`);
for (const file of ruleFiles) {
  if (!read(dictionary).includes(`Documents/business/${basename(file)}`)) report(dictionary, `does not mention Documents/business/${basename(file)}`);
}

// 2. Relative links lead to a file and, when they name one, to a heading.
const slug = (heading) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
for (const file of markdown) {
  const text = read(file)
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]*`/g, "");
  for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z]+:/i.test(target)) continue;
    const [path, anchor] = target.split("#");
    const destination = path ? resolve(dirname(file), path) : file;
    if (!existsSync(destination)) report(file, `links to ${target}, which does not exist`);
    else if (anchor && destination.endsWith(".md")) {
      const headings = [...read(destination).matchAll(/^#+ (.+)$/gm)].map(([, heading]) => slug(heading));
      if (!headings.includes(anchor)) report(file, `links to ${target}, but that heading does not exist`);
    }
  }
}

// 3. Every rule has a unique ID, names something that exists in the code, and quotes a real test.
const code = [...files(join(backend, "src"), /\.ts$/), ...files(join(backend, "drizzle"), /\.sql$/)].map(read).join("\n");
const tests = [...files(join(backend, "tests"), /\.ts$/), ...files(join(root, "Spark_Core/frontend/tests"), /\.tsx?$/)].map(read).join("\n");
const seen = new Map();
let untested = 0;
for (const file of ruleFiles) {
  const text = read(file);
  for (const row of text.split("\n").filter((line) => /^\| [A-Z]{3}-\d+ \|/.test(line))) {
    const cells = row.split(/(?<!\\)\|/).slice(1, -1).map((cell) => cell.trim());
    const [id, , enforced, tested] = cells;
    if (cells.length !== 4) {
      report(file, `${id} needs exactly four columns`);
      continue;
    }
    if (seen.has(id)) report(file, `${id} is already used in ${seen.get(id)}`);
    seen.set(id, basename(file));
    const names = [...enforced.matchAll(/`([^`]+)`/g)].map(([, name]) => name);
    if (names.length === 0) report(file, `${id} does not say where it is enforced`);
    for (const name of names) {
      if (name.startsWith("src/") ? !existsSync(join(backend, name)) : !code.includes(name)) report(file, `${id} names \`${name}\`, which is not in the backend`);
    }
    const titles = [...tested.matchAll(/"([^"]+)"/g)].map(([, title]) => title);
    if (tested === "none") untested += 1;
    else if (titles.length === 0) report(file, `${id} must quote a test title or say none`);
    for (const title of titles) if (!tests.includes(title)) report(file, `${id} quotes the test "${title}", which does not exist`);
  }
  // Rules mentioned in prose must exist too.
  for (const [, id] of text.matchAll(/\b([A-Z]{3}-\d+)\b/g)) if (!ruleFiles.some((other) => read(other).includes(`| ${id} |`))) report(file, `mentions ${id}, which is not a rule`);
  for (const [, path] of text.matchAll(/`(src\/[\w/.-]+)`/g)) if (!existsSync(join(backend, path))) report(file, `names \`${path}\`, which does not exist`);
}

// 4. The dictionary's code names and paths are real.
for (const [, name] of read(dictionary).matchAll(/`([^`\n]+)`/g)) {
  if (/^(Documents|Spark_Core)\//.test(name) ? !existsSync(join(root, name)) : /^[a-z]+(_[a-z]+)+$/.test(name) && !code.includes(name)) report(dictionary, `names \`${name}\`, which does not exist`);
}

// 5. No feature and no story is left without a rule file.
const allRules = ruleFiles.map(read).join("\n");
for (const file of files(join(backend, "src/routes"), /\.ts$/)) {
  const path = relative(backend, file).replaceAll("\\", "/");
  const servesEndpoints = /\/api\/v1\//.test(read(file)) && /\.(get|post|put|patch|delete)\b/.test(read(file));
  if (servesEndpoints && !allRules.includes(`\`${path}\``) && !allRules.includes(`\`${dirname(path)}\``)) report(file, "serves endpoints but no file in Documents/business names it");
}
const covered = new Set();
for (const [, area, from, last] of `${allRules}\n${read(dictionary)}`.matchAll(/US-([A-Z])(\d+)(?: to US-[A-Z](\d+))?/g)) {
  for (let n = Number(from); n <= Number(last ?? from); n += 1) covered.add(`US-${area}${n}`);
}
const stories = join(root, "Documents/product/user-stories.md");
for (const [, id] of read(stories).matchAll(/^### (US-[A-Z]\d+):/gm)) if (!covered.has(id)) report(stories, `${id} is not named in Documents/business or CLAUDE.md`);

if (problems.length > 0) {
  console.error(`Documentation check failed (${problems.length}):\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
  process.exit(1);
}
console.log(`Documentation check passed: CLAUDE.md has ${lines} of ${MAX_DICTIONARY_LINES} lines, ${seen.size} rules in ${ruleFiles.length} files, ${untested} without a test of their own.`);
