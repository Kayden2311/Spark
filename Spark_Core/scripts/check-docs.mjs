// Checks that the business documentation still matches the repository. Run from Spark_Core: pnpm check:docs
import { execFileSync } from "node:child_process";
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
const verifySparkAgentsDir = join(root, ".agents/skills/verify-spark");
const verifySparkAgentsSkill = join(verifySparkAgentsDir, "SKILL.md");
const verifySparkClaudeSkill = join(root, ".claude/skills/verify-spark/SKILL.md");
const verifySparkMarkdown = existsSync(verifySparkAgentsDir) ? files(verifySparkAgentsDir, /\.md$/i) : [];

// Imported pstack skills are allow-listed in .gitignore between marker lines so personal skills stay ignored.
const IMPORT_START = "# pstack-import:start";
const IMPORT_END = "# pstack-import:end";
const pstackNotice = join(root, ".agents/PSTACK-NOTICE.md");
const pstackLicense = join(root, ".agents/PSTACK-LICENSE");
const EXPLICIT_ONLY_SENTENCE = "Use only when a person or another skill asks for it.";
const PSTACK_EXECUTABLES = [
  ".agents/skills/kayden-mode/scripts/watch-pr/watch-pr",
  ".agents/skills/kayden-mode/scripts/worktree-audit.sh",
  ".agents/skills/show-me-your-work/scripts/log.sh",
  ".agents/skills/statechart/scripts/statechart",
  ".agents/skills/statechart/scripts/test/java.ts",
];
const SPARK_HARNESS_DOCS = [
  ".agents/docs/harness/codex.md",
  ".agents/docs/harness/spark.md",
];
const gitignore = read(join(root, ".gitignore"));
const importStartIndex = gitignore.indexOf(IMPORT_START);
const importEndIndex = gitignore.indexOf(IMPORT_END);
const importedAgentsSkills = new Set();
const importedClaudeSkills = new Set();
const importedDirs = [".agents/docs", ".agents/agents", ".agents/automations"];
const importedFiles = [];

if (!existsSync(pstackNotice)) report(pstackNotice, "is missing");
if (!existsSync(pstackLicense)) report(pstackLicense, "is missing");
if (importStartIndex === -1 || importEndIndex === -1 || importEndIndex < importStartIndex) {
  report(join(root, ".gitignore"), `must list imported pstack folders between ${IMPORT_START} and ${IMPORT_END}`);
} else {
  const block = gitignore.slice(importStartIndex + IMPORT_START.length, importEndIndex);
  for (const rawLine of block.split("\n")) {
    const line = rawLine.trim();
    const agentsSkill = line.match(/^!\.agents\/skills\/([^/]+)\/$/);
    if (agentsSkill) importedAgentsSkills.add(agentsSkill[1]);
    const claudeSkill = line.match(/^!\.claude\/skills\/([^/]+)\/$/);
    if (claudeSkill) importedClaudeSkills.add(claudeSkill[1]);
  }
  if (importedAgentsSkills.size === 0 && importedClaudeSkills.size === 0) {
    report(join(root, ".gitignore"), `has no imported skills between ${IMPORT_START} and ${IMPORT_END}`);
  }
}

for (const name of importedAgentsSkills) importedDirs.push(`.agents/skills/${name}`);
for (const name of importedClaudeSkills) importedDirs.push(`.claude/skills/${name}`);
for (const relDir of importedDirs) {
  const absDir = join(root, relDir);
  if (existsSync(absDir)) importedFiles.push(...files(absDir, /./));
}
if (existsSync(pstackNotice)) importedFiles.push(pstackNotice);

const importedMarkdown = importedFiles.filter((file) => /\.md$/i.test(file));
const markdown = [dictionary, claude, join(root, "README.md"), join(root, "Spark_Core/README.md"), ...skills, ...verifySparkMarkdown, ...(existsSync(verifySparkClaudeSkill) ? [verifySparkClaudeSkill] : []), ...importedMarkdown, ...files(join(root, "Documents"), /\.md$/)];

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

// Imported pstack skills live once in .agents/skills/<name>; .claude/skills/<name>/SKILL.md points Claude to it.
const frontmatter = (text) => text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1] ?? "";
for (const name of importedAgentsSkills) {
  if (!importedClaudeSkills.has(name)) report(join(root, ".gitignore"), `lists .agents/skills/${name}/ without matching .claude/skills/${name}/`);
}
for (const name of importedClaudeSkills) {
  if (!importedAgentsSkills.has(name)) report(join(root, ".gitignore"), `lists .claude/skills/${name}/ without matching .agents/skills/${name}/`);
}
for (const name of new Set([...importedAgentsSkills, ...importedClaudeSkills])) {
  const agentsSkill = join(root, `.agents/skills/${name}/SKILL.md`);
  const claudeSkill = join(root, `.claude/skills/${name}/SKILL.md`);
  if (!existsSync(agentsSkill)) report(agentsSkill, "is missing");
  if (!existsSync(claudeSkill)) report(claudeSkill, "is missing");
  else if (!read(claudeSkill).includes(`.agents/skills/${name}/SKILL.md`)) {
    report(claudeSkill, `must point to .agents/skills/${name}/SKILL.md`);
  }
}
for (const file of importedFiles) {
  const rel = relative(root, file).replaceAll("\\", "/");
  if (rel.startsWith(".agents/") && basename(file) === "SKILL.md") {
    const fm = frontmatter(read(file));
    if (/^(argument-hint|disable-model-invocation):/m.test(fm)) {
      report(file, "must not hold argument-hint or disable-model-invocation in frontmatter, which hides a skill from Antigravity");
    }
  }
  if (file === pstackNotice || file === pstackLicense) continue;
  if (/poteto/i.test(rel)) report(file, "must not contain 'poteto' in its path");
  const content = read(file);
  if (/poteto/i.test(content)) report(file, "must not contain 'poteto' (allowed only in .agents/PSTACK-NOTICE.md and .agents/PSTACK-LICENSE)");
}
for (const file of skills) {
  const rel = relative(root, file).replaceAll("\\", "/");
  if (/poteto/i.test(rel) || /poteto/i.test(read(file))) report(file, "must not contain 'poteto'");
}

// Spark harness guides must exist alongside the imported harness docs.
for (const relPath of SPARK_HARNESS_DOCS) {
  const absPath = join(root, relPath);
  if (!existsSync(absPath)) report(absPath, "is missing");
}

// verify-spark lives in .agents/skills/verify-spark/ with a Claude Code pointer in .claude/skills/verify-spark/.
if (!existsSync(verifySparkAgentsSkill)) {
  report(verifySparkAgentsSkill, "is missing");
} else {
  const fm = frontmatter(read(verifySparkAgentsSkill));
  if (!/^name:\s*verify-spark\s*$/m.test(fm)) report(verifySparkAgentsSkill, "frontmatter must set name: verify-spark");
  if (!/^description:\s*\S+/m.test(fm)) report(verifySparkAgentsSkill, "frontmatter must include a non-empty description");
  if (/^(argument-hint|disable-model-invocation):/m.test(fm)) {
    report(verifySparkAgentsSkill, "must not hold argument-hint or disable-model-invocation in frontmatter, which hides a skill from Antigravity");
  }
}
if (!existsSync(verifySparkClaudeSkill)) {
  report(verifySparkClaudeSkill, "is missing");
} else if (!read(verifySparkClaudeSkill).includes(".agents/skills/verify-spark/SKILL.md")) {
  report(verifySparkClaudeSkill, "must point to .agents/skills/verify-spark/SKILL.md");
}
if (!existsSync(join(verifySparkAgentsDir, "features/README.md"))) {
  report(join(verifySparkAgentsDir, "features/README.md"), "is missing");
}
for (const file of [...verifySparkMarkdown, ...(existsSync(verifySparkClaudeSkill) ? [verifySparkClaudeSkill] : [])]) {
  const rel = relative(root, file).replaceAll("\\", "/");
  if (/poteto/i.test(rel) || /poteto/i.test(read(file))) report(file, "must not contain 'poteto'");
}

// Validate all imported skill policies: kayden-mode is implicit; all other imported skills are explicit-only.
const IMPLICIT_IMPORTED_SKILLS = new Set(["kayden-mode"]);
const checkSkillYamlDesc = (file, fm) => {
  const descLine = fm.match(/^description:.*$/m)?.[0] ?? "";
  if (/^description:\s*[>|]-?\s+\S/.test(descLine)) {
    report(file, `has invalid YAML block scalar header: ${descLine}`);
  }
  return descLine;
};

for (const name of importedAgentsSkills) {
  const agentsPath = join(root, `.agents/skills/${name}/SKILL.md`);
  const claudePath = join(root, `.claude/skills/${name}/SKILL.md`);
  const openaiPath = join(root, `.agents/skills/${name}/agents/openai.yaml`);
  if (!existsSync(agentsPath)) continue;

  const agentsText = read(agentsPath);
  const agentsDesc = checkSkillYamlDesc(agentsPath, frontmatter(agentsText));
  const claudeFm = existsSync(claudePath) ? frontmatter(read(claudePath)) : "";
  if (existsSync(claudePath)) checkSkillYamlDesc(claudePath, claudeFm);

  if (IMPLICIT_IMPORTED_SKILLS.has(name)) {
    if (agentsDesc.includes(EXPLICIT_ONLY_SENTENCE)) report(agentsPath, `must not restrict ${name} to explicit-only invocation`);
    if (name === "kayden-mode") {
      if (!agentsDesc.includes("multi-step work in Spark")) report(agentsPath, "description must say it is for multi-step work in Spark");
      if (!agentsText.includes("../../docs/harness/spark.md")) report(agentsPath, "must instruct reading ../../docs/harness/spark.md before anything else");
    }
    if (existsSync(claudePath) && /^disable-model-invocation:/m.test(claudeFm)) {
      report(claudePath, `must not set disable-model-invocation so Claude Code can use ${name} implicitly`);
    }
    if (!existsSync(openaiPath) || !/allow_implicit_invocation:\s*true\b/.test(read(openaiPath))) {
      report(openaiPath, "must exist and set allow_implicit_invocation: true for Codex");
    }
  } else {
    if (!agentsDesc.includes(EXPLICIT_ONLY_SENTENCE)) {
      report(agentsPath, `description must include "${EXPLICIT_ONLY_SENTENCE}"`);
    }
    if (existsSync(claudePath) && !/^disable-model-invocation:\s*true\s*$/m.test(claudeFm)) {
      report(claudePath, "must set disable-model-invocation: true");
    }
    if (!existsSync(openaiPath) || !/allow_implicit_invocation:\s*false\b/.test(read(openaiPath))) {
      report(openaiPath, "must exist and set allow_implicit_invocation: false for Codex");
    }
  }
}

// Preserve executable mode (git 100755) for scripts that are executable in upstream pstack.
for (const relPath of PSTACK_EXECUTABLES) {
  const absPath = join(root, relPath);
  if (!existsSync(absPath)) {
    report(absPath, "is missing");
    continue;
  }
  const staged = execFileSync("git", ["-C", root, "ls-files", "-s", "--", relPath], { encoding: "utf8" }).trim();
  if (!staged.startsWith("100755 ")) {
    report(absPath, `must have git mode 100755 (got ${staged || "untracked"})`);
  }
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
