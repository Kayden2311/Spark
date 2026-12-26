// Checks that the business documentation still matches the repository. Run from Spark_Core: pnpm check:docs
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const backend = join(root, "Spark_Core/backend");
const business = join(root, "Documents/business");
// Codex and Antigravity read AGENTS.md by themselves; Claude Code reads CLAUDE.md, which loads it.
const dictionary = join(root, "AGENTS.md");
const claude = join(root, "CLAUDE.md");
const MAX_DICTIONARY_LINES = 200;
const MAX_DICTIONARY_BYTES = 24_000; // Antigravity cuts off the rest of a longer file without saying so.

const problems = [];
const report = (file, message) => problems.push(`${relative(root, file).replaceAll("\\", "/")}: ${message}`);
const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const files = (dir, extension) =>
  readdirSync(dir, { recursive: true })
    .map((name) => join(dir, name))
    .filter((file) => extension.test(file) && statSync(file).isFile());

for (const file of [dictionary, claude]) {
  if (existsSync(file)) continue;
  console.error(`${basename(file)} is missing`);
  process.exit(1);
}

const ruleFiles = files(business, /\.md$/);
const skillsIn = (folder) => (existsSync(join(root, folder)) ? files(join(root, folder), /[\\/]spark-[\w-]+[\\/]SKILL\.md$/) : []);
const skills = [...skillsIn(".claude/skills"), ...skillsIn(".agents/skills")];
const markdown = [dictionary, claude, join(root, "README.md"), join(root, "Spark_Core/README.md"), ...skills, ...files(join(root, "Documents"), /\.md$/)];

// 1. The dictionary stays short enough to be read in full, and leads to every rule file.
const lines = read(dictionary).trimEnd().split("\n").length;
if (lines > MAX_DICTIONARY_LINES) report(dictionary, `has ${lines} lines, the limit is ${MAX_DICTIONARY_LINES}`);
const bytes = statSync(dictionary).size;
if (bytes > MAX_DICTIONARY_BYTES) report(dictionary, `has ${bytes} bytes, the limit is ${MAX_DICTIONARY_BYTES}`);
for (const file of ruleFiles) {
  if (!read(dictionary).includes(`Documents/business/${basename(file)}`)) report(dictionary, `does not mention Documents/business/${basename(file)}`);
}

// Every AI tool gets the same instructions and the same skills. Settings that only Claude Code knows stay out of
// .agents: Antigravity hides a skill with disable-model-invocation from the agent.
const withoutClaudeSettings = (text) => text.replace(/^(argument-hint|disable-model-invocation):.*\n/gm, "");
if (!/^@AGENTS\.md$/m.test(read(claude))) report(claude, "must load the shared instructions with a line @AGENTS.md");
for (const file of skills) {
  const path = relative(root, file).replaceAll("\\", "/");
  const shared = path.startsWith(".agents/");
  const twin = shared ? path.replace(".agents/", ".claude/") : path.replace(".claude/", ".agents/");
  if (!existsSync(join(root, twin)) || withoutClaudeSettings(read(join(root, twin))) !== withoutClaudeSettings(read(file))) report(file, `must say the same as ${twin}`);
  if (shared && withoutClaudeSettings(read(file)) !== read(file)) report(file, "must not hold argument-hint or disable-model-invocation, which only Claude Code knows");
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
for (const [, id] of read(stories).matchAll(/^### (US-[A-Z]\d+):/gm)) if (!covered.has(id)) report(stories, `${id} is not named in Documents/business or AGENTS.md`);
const checklist = join(root, "Documents/product/business-coverage.md");
const storyIds = [...read(stories).matchAll(/^### (US-[A-Z]\d+):/gm)].map(([, id]) => id);
const listed = [...read(checklist).matchAll(/^- \[[ x]\] \*\*(US-[A-Z]\d+)\*\*/gm)].map(([, id]) => id);
for (const id of new Set([...storyIds, ...listed])) {
  const times = listed.filter((other) => other === id).length;
  if (!storyIds.includes(id)) report(checklist, `lists ${id}, which is not a story`);
  else if (times !== 1) report(checklist, `must list ${id} once, not ${times} times`);
}

if (problems.length > 0) {
  console.error(`Documentation check failed (${problems.length}):\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
  process.exit(1);
}
console.log(`Documentation check passed: AGENTS.md has ${lines} of ${MAX_DICTIONARY_LINES} lines, ${seen.size} rules in ${ruleFiles.length} files, ${untested} without a test of their own.`);
