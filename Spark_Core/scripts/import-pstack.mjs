// Imports the pinned pstack mirror into .agents (single source) with short Claude Code wrappers in .claude/skills.
// Usage from Spark_Core: node scripts/import-pstack.mjs <path-to-pstack-mirror>
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PINNED_COMMIT = "8b6f0a1f7f2bb11009816b76701f03ed5ebb56c7";
const UPSTREAM_REPO = "https://github.com/cursor/plugins/tree/main/pstack";
const MIRROR_REPO = "https://github.com/backnotprop/pstack";
const SOURCE_DIRS = ["skills", "docs", "agents", "automations"];
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".ico", ".avif"]);
const IMPORT_START = "# pstack-import:start";
const IMPORT_END = "# pstack-import:end";
const EXPLICIT_ONLY_SENTENCE = "Use only when a person or another skill asks for it.";
const IMPLICIT_SKILLS = new Set(["kayden-mode"]);
const FORCED_EXPLICIT_SKILLS = new Set(["setup-pstack"]);
const SPARK_OWNED_DOCS = [
  ".agents/docs/harness/codex.md",
  ".agents/docs/harness/spark.md",
];

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const srcArg = process.argv[2];
if (!srcArg) {
  console.error("Usage: node scripts/import-pstack.mjs <folder-with-pstack-mirror>");
  process.exit(1);
}
const srcRoot = resolve(srcArg);
if (!existsSync(srcRoot)) {
  console.error(`Source folder does not exist: ${srcRoot}`);
  process.exit(1);
}

let headCommit;
try {
  headCommit = execFileSync("git", ["-C", srcRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
} catch {
  console.error(`Source folder is not a git repository: ${srcRoot}`);
  process.exit(1);
}
if (headCommit !== PINNED_COMMIT) {
  console.error(`Refusing commit ${headCommit}. Expected pinned commit ${PINNED_COMMIT}.`);
  process.exit(1);
}

const normalizeLf = (text) => text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
const readLf = (file) => normalizeLf(readFileSync(file, "utf8"));

const renamePath = (relPath) =>
  relPath
    .replaceAll("poteto-mode", "kayden-mode")
    .replaceAll("poteto-help", "kayden-help")
    .replaceAll("poteto-agent", "kayden-agent");

// Read executable files (git mode 100755) dynamically from the pinned upstream commit.
const upstreamExecutables = new Set(
  execFileSync("git", ["-C", srcRoot, "ls-tree", "-r", PINNED_COMMIT], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.startsWith("100755 "))
    .map((line) => line.split("\t")[1]?.trim())
    .filter((relPath) => relPath && SOURCE_DIRS.some((dir) => relPath.startsWith(`${dir}/`))),
);

const replaceExact = (text, from, to, destRelPath) => {
  if (!text.includes(from)) {
    throw new Error(`Expected snippet not found in ${destRelPath}: ${from.slice(0, 80)}`);
  }
  return text.replace(from, to);
};

const renameText = (text, destRelPath) => {
  let out = text
    .replaceAll("poteto-mode", "kayden-mode")
    .replaceAll("poteto-help", "kayden-help")
    .replaceAll("poteto-agent", "kayden-agent")
    .replaceAll("Poteto mode", "Kayden mode")
    .replaceAll("Poteto help", "Kayden help")
    .replaceAll("Poteto subagent", "Kayden subagent");

  if (destRelPath === ".agents/skills/kayden-mode/SKILL.md") {
    out = replaceExact(
      out,
      "description: poteto's agent style for concise, detailed responses, deliberate subagents, unslopped prose, simple code, and verified work. Use for poteto, /kayden-mode, or requests to work in this style.",
      "description: kayden's agent style for concise, detailed responses, deliberate subagents, unslopped prose, simple code, and verified work. Use for multi-step work in Spark, kayden, /kayden-mode, or requests to work in this style.",
      destRelPath,
    );
    out = replaceExact(
      out,
      "# Kayden mode\n",
      "# Kayden mode\n\n**In Spark, read [`../../docs/harness/spark.md`](../../docs/harness/spark.md) before anything else. Where this skill, its playbooks, or any routed skill disagrees with `AGENTS.md` or `spark.md`, Spark's rules win.**\n",
      destRelPath,
    );
    out = replaceExact(
      out,
      "See `docs/harness/antigravity.md` for Antigravity tier, tool, and path mappings, and `docs/harness/hermes.md` for Hermes tool, subagent, model, and path mappings.",
      "See `docs/harness/antigravity.md`, `docs/harness/claude-code.md`, `docs/harness/codex.md`, and `docs/harness/hermes.md` for tool, subagent, model, and path mappings, and `docs/harness/spark.md` for Spark overrides.",
      destRelPath,
    );
    out = replaceExact(
      out,
      "`spawn_agent` in Codex,",
      "Codex subagents (exact tool schema unverified; see `docs/harness/codex.md`),",
      destRelPath,
    );
  }

  if (destRelPath === ".agents/skills/kayden-mode/worker.md") {
    out = `**In Spark, read [\`../../docs/harness/spark.md\`](../../docs/harness/spark.md) and \`AGENTS.md\` before anything else. Where this file disagrees with Spark's rules (questions, PR drafts/template, pushing, merging, deleting, or sending messages), Spark's rules win.**\n\n${out}`;
  }

  if (destRelPath === ".agents/agents/kayden-agent.md") {
    out = replaceExact(
      out,
      "# Kayden subagent\n",
      "# Kayden subagent\n\n**In Spark, read [`../docs/harness/spark.md`](../docs/harness/spark.md) and `AGENTS.md` before anything else. Where this file or `kayden-mode` disagrees with Spark's rules, Spark's rules win.**\n",
      destRelPath,
    );
    out = replaceExact(
      out,
      "With no path, before any other work, search `~/.cursor/plugins/` for a file whose path ends in `skills/kayden-mode/SKILL.md`. If more than one file matches, use the copy whose `.cursor-plugin/plugin.json` has the highest `version`.",
      "With no path, before any other work, read `.agents/skills/kayden-mode/SKILL.md` in this repository.",
      destRelPath,
    );
  }

  if (destRelPath === ".agents/skills/kayden-help/SKILL.md") {
    out = replaceExact(
      out,
      "1. Install with `/add-plugin pstack` in chat, or from Customize in the sidebar. Outside Cursor, run `npx skills add backnotprop/pstack` and pick the skills.",
      "1. These skills are already in this repository under `.agents/skills/` (for Codex and Antigravity) and `.claude/skills/` (for Claude Code). No installation is needed.",
      destRelPath,
    );
    out = replaceExact(
      out,
      "Installing changes nothing until the user invokes a skill. Only `/setup-pstack` loads from the user's words. The [README](../../README.md) and [guide page 1](../../docs/guide/01-setup.md) have the details.",
      "These skills are already in this repository. Only `kayden-mode` may load automatically for multi-step work; `/setup-pstack` and the other imported skills run only when invoked. See [PSTACK-NOTICE](../../PSTACK-NOTICE.md) and [guide page 1](../../docs/guide/01-setup.md) for details.",
      destRelPath,
    );
    out = replaceExact(
      out,
      "pstack is built for Cursor, and it also installs in Claude Code with `/plugin marketplace add cursor/plugins`, then `/plugin install pstack@cursor-plugins`. There, each command takes a `pstack:` prefix, such as `/pstack:kayden-mode`. The [Claude Code adapter](../../docs/harness/claude-code.md) maps the Cursor names, and a step that needs a Cursor-only feature, such as Bugbot or Automations, is skipped with a one-line note.",
      "pstack was written for Cursor. In this repository, every skill is already in `.agents/skills/` with a wrapper in `.claude/skills/` (no `pstack:` prefix). The [Claude Code adapter](../../docs/harness/claude-code.md), [Codex adapter](../../docs/harness/codex.md), [Antigravity adapter](../../docs/harness/antigravity.md), and [Hermes adapter](../../docs/harness/hermes.md) map Cursor names, and Spark overrides live in [`spark.md`](../../docs/harness/spark.md).",
      destRelPath,
    );
    out = replaceExact(
      out,
      "This mirror's skills also work in other harnesses (Claude Code, Codex, Pi, OpenCode, and others) through `npx skills add backnotprop/pstack`. The Harness section of [`kayden-mode`](../kayden-mode/SKILL.md) maps Cursor's subagent, question, transcript, and settings paths to the harness's own. Custom Modes and `/loop` are Cursor features.",
      "These skills are already in this repository for Claude Code, Codex, and Antigravity. Read [`spark.md`](../../docs/harness/spark.md) first, and use the Harness section of [`kayden-mode`](../kayden-mode/SKILL.md) to map Cursor's tool names and paths. Custom Modes and `/loop` are Cursor features.",
      destRelPath,
    );
    out = replaceExact(
      out,
      "Only `/setup-pstack` loads from the user's words. The others load when the user types them or when `/kayden-mode` runs them, and it doesn't run every skill.",
      "Only `kayden-mode` may load automatically for multi-step work in Spark. `/setup-pstack` and the other imported skills run only when a person or another skill invokes them.",
      destRelPath,
    );
  }

  if (destRelPath === ".agents/docs/harness/antigravity.md") {
    out = replaceExact(
      out,
      "Install pstack as a plugin or as standalone skills:\n\n- Plugin install. Run `agy plugin install https://github.com/backnotprop/pstack`, or place the repo in `.agents/plugins/` for a workspace or `~/.gemini/config/plugins/` for a global install. Antigravity loads the root `plugin.json` directly. It registers the bundled skills and the `comment-sicko` agent. Spawn `kayden-agent` as Subagent fields below says. Type plugin skills as `/pstack:<name>`.\n- Standalone skill install. Run `npx skills add backnotprop/pstack` to install skills into `.agents/skills/` or `~/.gemini/config/skills/`. Type standalone skills as `/<name>`. Antigravity has a built-in `/swarm` command. Plugin installs avoid that collision with `/pstack:swarm`. On a standalone install, read `<pstack>/skills/swarm/SKILL.md` directly if the built-in `/swarm` takes precedence.",
      "These skills are already in this repository under `.agents/skills/`. Antigravity reads them directly without installing a plugin. Because Antigravity has a built-in `/swarm` command, read `.agents/skills/swarm/SKILL.md` directly if the built-in `/swarm` takes precedence.",
      destRelPath,
    );
    out = replaceExact(
      out,
      "When you ask the user to type a skill, write `/pstack:<name>` for a plugin install or `/<name>` for a standalone skill install.",
      "When you ask the user to type a skill, write `/<name>` (no `pstack:` prefix in Spark).",
      destRelPath,
    );
    out = replaceExact(
      out,
      "On a plugin install, `comment-sicko` loads as a bundled agent (`TypeName: \"comment-sicko\"`). Otherwise spawn `TypeName: \"self\"`",
      "Spawn `TypeName: \"self\"`",
      destRelPath,
    );
  }

  if (destRelPath === ".agents/docs/harness/claude-code.md") {
    out = replaceExact(
      out,
      "When you tell the user to type it, write `/pstack:<name>`.",
      "When you tell the user to type it, write `/<name>` (no `pstack:` prefix in Spark).",
      destRelPath,
    );
    out = replaceExact(
      out,
      "| `kayden-agent`, `comment-sicko` | `pstack:kayden-agent`, `pstack:comment-sicko` |\n| The `model:` line in `kayden-agent`'s file | It holds a Cursor slug. Pass `model` and `effort` on every `Agent` call that spawns `pstack:kayden-agent`, mapped with the Models table, so that slug never reaches the API. |",
      "| `kayden-agent`, `comment-sicko` | Spawn `subagent_type: \"general-purpose\"` with `.agents/agents/kayden-agent.md` or `.agents/skills/no-comments/references/comment-sicko.md`, because Spark keeps no agents in `.claude/agents/`. |",
      destRelPath,
    );
    out = replaceExact(
      out,
      "The plugin ships the skills, `docs/guide/`, and `README.md`.",
      "Spark ships the skills, `docs/`, `agents/`, `automations/`, `PSTACK-NOTICE.md`, and `PSTACK-LICENSE` under `.agents/`.",
      destRelPath,
    );
  }

  if (destRelPath === ".agents/docs/harness/hermes.md") {
    out = replaceExact(
      out,
      "Install a skill from this repo with `hermes skills install backnotprop/pstack/<name>`, one name per skill. To run the whole repo from a clone instead, add its `skills/` folder to `skills.external_dirs` in `config.yaml` and Hermes loads every skill in place.",
      "These skills are already in this repository under `.agents/skills/`.",
      destRelPath,
    );
    out = replaceExact(
      out,
      "Install the skills you want rather than all of them, turn the rest off with `hermes skills config`, and raise `skills.index_desc_limit` (default 60) if pstack's descriptions clip mid-sentence.",
      "Turn unused skills off with `hermes skills config`, and raise `skills.index_desc_limit` (default 60) if pstack's descriptions clip mid-sentence.",
      destRelPath,
    );
    out = replaceExact(
      out,
      "The root `plugin.json` here is not a Hermes plugin.",
      "Spark does not include a root `plugin.json`.",
      destRelPath,
    );
  }

  if (destRelPath === ".agents/docs/guide/01-setup.md") {
    out = replaceExact(
      out,
      "## Install the plugin\n\nIn a Cursor chat, run:\n\n```text\n/add-plugin pstack\n```\n\nCursor confirms the plugin is installed.\n\nIn Claude Code, run `/plugin marketplace add cursor/plugins`, then `/plugin install pstack@cursor-plugins`. Claude Code prefixes plugin commands, so each command in this guide takes a `pstack:` prefix there, such as `/pstack:setup-pstack`, which writes its model rule to `~/.claude/rules/pstack-models.md`. The [Claude Code adapter](../harness/claude-code.md) covers the other differences.",
      "## Bundled skills\n\nIn this repository, all skills are already present under `.agents/skills/` and wrapped under `.claude/skills/` without a `pstack:` prefix. No plugin installation is needed. The [Claude Code adapter](../harness/claude-code.md), [Codex adapter](../harness/codex.md), [Antigravity adapter](../harness/antigravity.md), and [Hermes adapter](../harness/hermes.md) cover harness differences, and [Spark overrides](../harness/spark.md) win where they disagree.",
      destRelPath,
    );
    out = replaceExact(
      out,
      "Say yes and it writes `.cursor/skills/verify-<app>/`,",
      "Say yes and it writes `.agents/skills/verify-<app>/` (in Spark, see `spark.md`),",
      destRelPath,
    );
  }

  if (destRelPath === ".agents/docs/guide/06-verify-and-ship.md") {
    out = replaceExact(
      out,
      "`.cursor/skills/verify-<app>/`",
      "`.agents/skills/verify-<app>/`",
      destRelPath,
    );
  }

  if (destRelPath === ".agents/docs/guide/README.md") {
    out = replaceExact(
      out,
      "1. [Set up pstack](./01-setup.md). Install the plugin and pick your models.",
      "1. [Set up pstack](./01-setup.md). See the bundled skills and pick your models.",
      destRelPath,
    );
  }

  if (destRelPath === ".agents/skills/make-bot-ui/SKILL.md") {
    out = replaceExact(
      out,
      "# How to make a bot UI\n",
      "# How to make a bot UI\n\n> **Needs Cursor.** This skill depends on Cursor Automations (`update_state` routines, `api2.cursor.sh/automations` webhooks, and `SendToUser` secret requests). It does not work in Spark as-is.\n",
      destRelPath,
    );
  }

  if (destRelPath === ".agents/automations/benny/README.md") {
    out = replaceExact(
      out,
      "# benny\n",
      "# benny\n\n> **Needs Cursor and Slack.** Benny is a dormant automation pack built for Cursor Automations and Slack issue channels. It does not run in Spark.\n",
      destRelPath,
    );
  }

  if (destRelPath === ".agents/automations/benny/FOR_AGENTS.md") {
    out = replaceExact(
      out,
      "# benny automation intent\n",
      "# benny automation intent\n\n> **Needs Cursor and Slack.** Benny is dormant in Spark and requires Cursor Automations and Slack issue channels.\n",
      destRelPath,
    );
  }

  if (/^\.agents\/automations\/benny\/skills\/[^/]+\/SKILL\.md$/.test(destRelPath)) {
    out = out.replace(/^(# .+)\n/, "$1\n\n> **Needs Cursor and Slack.** This dormant automation skill does not run in Spark.\n");
  }

  if (destRelPath.startsWith(".agents/docs/guide/") && destRelPath.endsWith(".md")) {
    // Strip markdown image tags whose picture files are excluded by policy.
    out = out.replace(/\n!\[[^\]]*\]\(\.\/images\/[^)]+\)\n/g, "\n");
  }

  return out;
};

const appendDescriptionSentence = (descLine, sentence) => {
  const match = descLine.match(/^description:\s*(.*)$/);
  if (!match) throw new Error(`Unexpected description line: ${descLine}`);
  const raw = match[1].trim();
  if (raw.includes(sentence)) return descLine;
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    return `description: ${raw.slice(0, -1)} ${sentence}"`;
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) {
    return `description: ${raw.slice(0, -1)} ${sentence}'`;
  }
  return `description: ${raw} ${sentence}`;
};

const removeDescriptionSentence = (descLine, sentence) => descLine.replace(` ${sentence}`, "").replace(sentence, "");

const transformSkillFrontmatter = (text, relPath, skillName) => {
  const match = text.match(/^---\n([\s\S]*?)\n---(\n[\s\S]*)?$/);
  if (!match) throw new Error(`Missing YAML frontmatter in ${relPath}`);
  const fmLines = match[1].split("\n");
  const body = match[2] ?? "";
  let hadDisable = false;
  const keptLines = [];
  let descriptionIndex = -1;
  let descriptionValue = "";

  for (let i = 0; i < fmLines.length; i += 1) {
    const line = fmLines[i];
    if (/^disable-model-invocation:\s*true\s*$/.test(line)) {
      hadDisable = true;
      continue;
    }
    if (/^disable-model-invocation:/.test(line)) {
      throw new Error(`Unexpected disable-model-invocation value in ${relPath}: ${line}`);
    }
    const descMatch = line.match(/^description:\s*(.*)$/);
    if (descMatch) {
      descriptionIndex = keptLines.length;
      const header = descMatch[1].trim();
      if (/^[>|]-?$/.test(header)) {
        // Fold multi-line YAML block scalar (e.g. make-bot-ui) into a single valid line so both .agents and .claude keep the full description.
        const parts = [];
        while (i + 1 < fmLines.length && /^\s+/.test(fmLines[i + 1])) {
          i += 1;
          parts.push(fmLines[i].trim());
        }
        descriptionValue = `description: ${JSON.stringify(parts.join(" "))}`;
      } else {
        descriptionValue = line;
      }
      keptLines.push(descriptionValue);
      continue;
    }
    keptLines.push(line);
  }

  if (descriptionIndex === -1) throw new Error(`Missing description in ${relPath}`);

  let explicitOnly = hadDisable;
  if (skillName && IMPLICIT_SKILLS.has(skillName)) explicitOnly = false;
  if (skillName && FORCED_EXPLICIT_SKILLS.has(skillName)) explicitOnly = true;

  const finalDescription = explicitOnly
    ? appendDescriptionSentence(descriptionValue, EXPLICIT_ONLY_SENTENCE)
    : removeDescriptionSentence(descriptionValue, EXPLICIT_ONLY_SENTENCE);
  keptLines[descriptionIndex] = finalDescription;

  return {
    text: `---\n${keptLines.join("\n")}\n---${body}`,
    descriptionLine: finalDescription,
    explicitOnly,
  };
};

const walkFiles = (dir) => {
  const results = [];
  const entries = readdirSync(dir).sort((a, b) => a.localeCompare(b));
  for (const entry of entries) {
    const full = join(dir, entry);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing symlink in source tree: ${full}`);
    }
    if (stat.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (stat.isFile()) {
      results.push(full);
    }
  }
  return results;
};

const writeFileLf = (absPath, content) => {
  const safePath = resolve(absPath);
  if (!safePath.startsWith(`${repoRoot}${process.platform === "win32" ? "\\" : "/"}`)) {
    throw new Error(`Refusing write outside repository root: ${safePath}`);
  }
  mkdirSync(dirname(safePath), { recursive: true });
  writeFileSync(safePath, normalizeLf(content), "utf8");
};

const openaiYamlContent = (allowImplicit) =>
  `# Written by Spark_Core/scripts/import-pstack.mjs. Do not edit.\npolicy:\n  allow_implicit_invocation: ${allowImplicit ? "true" : "false"}\n`;

// Preserve Spark-authored harness docs inside .agents/docs/harness/ across re-imports.
const preservedDocs = new Map();
for (const relPath of SPARK_OWNED_DOCS) {
  const absPath = join(repoRoot, relPath);
  if (existsSync(absPath)) preservedDocs.set(relPath, readFileSync(absPath, "utf8"));
}

// Build and validate all transformed files in memory BEFORE touching destination directories,
// so a failed import can never delete Spark-authored docs or previous valid imports.
const stagedWrites = [];
const topLevelSkills = new Map();
const importedExecutables = [];
let copiedFiles = 0;
let skippedImages = 0;

for (const sourceDir of SOURCE_DIRS) {
  const absSourceDir = join(srcRoot, sourceDir);
  if (!existsSync(absSourceDir)) throw new Error(`Missing expected source folder: ${sourceDir}`);
  for (const srcFile of walkFiles(absSourceDir)) {
    const relFromSrc = relative(srcRoot, srcFile).replaceAll("\\", "/");
    if (IMAGE_EXTENSIONS.has(extname(srcFile).toLowerCase())) {
      skippedImages += 1;
      continue;
    }
    const destRel = `.agents/${renamePath(relFromSrc)}`;
    let content = renameText(readLf(srcFile), destRel);

    const topLevelMatch = destRel.match(/^\.agents\/skills\/([^/]+)\/SKILL\.md$/);
    const isBennySkill = /^\.agents\/automations\/benny\/skills\/[^/]+\/SKILL\.md$/.test(destRel);
    if (topLevelMatch || isBennySkill) {
      const skillName = topLevelMatch ? topLevelMatch[1] : null;
      const transformed = transformSkillFrontmatter(content, relFromSrc, skillName);
      content = transformed.text;
      if (topLevelMatch) {
        topLevelSkills.set(topLevelMatch[1], {
          descriptionLine: transformed.descriptionLine,
          explicitOnly: transformed.explicitOnly,
        });
      }
    }

    if (/poteto/i.test(destRel) || /poteto/i.test(content)) {
      throw new Error(`Leftover 'poteto' reference after transform in ${destRel}`);
    }

    stagedWrites.push({ destRel, content });
    if (upstreamExecutables.has(relFromSrc)) {
      importedExecutables.push(destRel);
    }
    copiedFiles += 1;
  }
}

// Now remove only previously imported paths recorded between the .gitignore markers so personal skills stay untouched.
const gitignorePath = join(repoRoot, ".gitignore");
const existingGitignore = readLf(gitignorePath);
const startIdx = existingGitignore.indexOf(IMPORT_START);
const endIdx = existingGitignore.indexOf(IMPORT_END);
const previousEntries = [];
if (startIdx !== -1 && endIdx !== -1 && endIdx >= startIdx) {
  const block = existingGitignore.slice(startIdx + IMPORT_START.length, endIdx);
  for (const raw of block.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("!")) previousEntries.push(line.slice(1));
  }
}
for (const entry of previousEntries) {
  const target = resolve(repoRoot, entry);
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
}
for (const fixed of [".agents/docs", ".agents/agents", ".agents/automations", ".agents/PSTACK-NOTICE.md", ".agents/PSTACK-LICENSE"]) {
  const target = resolve(repoRoot, fixed);
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
}

for (const { destRel, content } of stagedWrites) {
  writeFileLf(join(repoRoot, destRel), content);
}

// Restore Spark-authored harness docs after importing pstack docs.
for (const [relPath, content] of preservedDocs) {
  writeFileLf(join(repoRoot, relPath), content);
}

// Generate or update Codex openai.yaml policies for implicit/forced-explicit overrides.
for (const name of IMPLICIT_SKILLS) {
  if (!topLevelSkills.has(name)) throw new Error(`Missing expected implicit skill: ${name}`);
  writeFileLf(join(repoRoot, `.agents/skills/${name}/agents/openai.yaml`), openaiYamlContent(true));
}
for (const name of FORCED_EXPLICIT_SKILLS) {
  if (!topLevelSkills.has(name)) throw new Error(`Missing expected explicit-only skill: ${name}`);
  writeFileLf(join(repoRoot, `.agents/skills/${name}/agents/openai.yaml`), openaiYamlContent(false));
}

// Generate short Claude Code wrapper skills pointing to the single source in .agents/skills/<name>/SKILL.md.
const sortedSkillNames = [...topLevelSkills.keys()].sort((a, b) => a.localeCompare(b));
for (const name of sortedSkillNames) {
  const meta = topLevelSkills.get(name);
  const fmLines = [`name: ${name}`, meta.descriptionLine];
  if (meta.explicitOnly) fmLines.push("disable-model-invocation: true");
  const wrapper = `---\n${fmLines.join("\n")}\n---\n\nRead [../../../.agents/skills/${name}/SKILL.md](../../../.agents/skills/${name}/SKILL.md) and follow it.\n`;
  writeFileLf(join(repoRoot, `.claude/skills/${name}/SKILL.md`), wrapper);
}

// Update .gitignore marker block deterministically without touching anything outside it.
const allowLines = [
  "!.agents/PSTACK-LICENSE",
  "!.agents/PSTACK-NOTICE.md",
  "!.agents/agents/",
  "!.agents/automations/",
  "!.agents/docs/",
  ...sortedSkillNames.map((name) => `!.agents/skills/${name}/`),
  ...sortedSkillNames.map((name) => `!.claude/skills/${name}/`),
];
const markerBlock = `${IMPORT_START}\n${allowLines.join("\n")}\n${IMPORT_END}`;
let updatedGitignore;
if (startIdx !== -1 && endIdx !== -1 && endIdx >= startIdx) {
  updatedGitignore =
    existingGitignore.slice(0, startIdx) + markerBlock + existingGitignore.slice(endIdx + IMPORT_END.length);
} else {
  updatedGitignore = `${existingGitignore.trimEnd()}\n\n${markerBlock}\n`;
}
writeFileLf(gitignorePath, updatedGitignore);

// Preserve executable bit (git mode 100755) for scripts marked 100755 in the pinned upstream commit.
importedExecutables.sort((a, b) => a.localeCompare(b));
for (const relPath of importedExecutables) {
  const absPath = join(repoRoot, relPath);
  if (process.platform !== "win32") chmodSync(absPath, 0o755);
  execFileSync("git", ["-C", repoRoot, "update-index", "--add", "--chmod=+x", "--", relPath], { stdio: "pipe" });
}

// Copy LICENSE verbatim and write attribution/changes notice.
writeFileLf(join(repoRoot, ".agents/PSTACK-LICENSE"), readLf(join(srcRoot, "LICENSE")));
const execListMd = importedExecutables.map((p) => `\`${p}\``).join(", ");
const notice = `# pstack notice

These agent skills, guides, agents, and dormant automations are imported from pstack by Lauren Tan under the MIT License (see [PSTACK-LICENSE](PSTACK-LICENSE)).

- Original author: Lauren Tan ([cursor/plugins/pstack](${UPSTREAM_REPO}))
- Import source: [${MIRROR_REPO}](${MIRROR_REPO}) at commit \`${PINNED_COMMIT}\`
- Imported by: \`Spark_Core/scripts/import-pstack.mjs\`

\`kayden-\` is the name of Spark's copy, not a claim to have written pstack.

## Changes made by Spark's import script

1. Copied \`skills/\`, \`docs/\`, \`agents/\`, and \`automations/\` into \`.agents/\`, excluding picture files and mirror root files/advertising (\`mirror-assets/\`, \`assets/\`, \`MIRROR.md\`, \`SYNC-LOG.md\`, \`README.md\`, \`.cursor-plugin/\`, \`plugin.json\`). Kept all 443 \`statechart\` test corpus files.
2. Removed markdown image embeds pointing to excluded \`./images/*\` files in \`.agents/docs/guide/*.md\`.
3. Renamed paths and text from \`poteto-mode\`, \`poteto-help\`, \`poteto-agent\` to \`kayden-mode\`, \`kayden-help\`, \`kayden-agent\`; headings \`Poteto mode\`, \`Poteto help\`, \`Poteto subagent\` to \`Kayden mode\`, \`Kayden help\`, \`Kayden subagent\`; and the trigger word in \`kayden-mode\`'s description (\`poteto\` to \`kayden\`).
4. Made \`kayden-mode\` implicitly usable in all three tools for multi-step work in Spark (no explicit-only sentence, no \`disable-model-invocation\` in Claude wrapper, \`allow_implicit_invocation: true\` in \`agents/openai.yaml\`).
5. Made \`setup-pstack\` explicit-only in all three tools (added \`${EXPLICIT_ONLY_SENTENCE}\`, added \`disable-model-invocation: true\` in Claude wrapper, generated \`agents/openai.yaml\` with \`allow_implicit_invocation: false\`).
6. Removed \`disable-model-invocation: true\` from all \`SKILL.md\` frontmatter inside \`.agents/\` (because it hides skills from Antigravity). For the other 58 imported skills and the 3 dormant Benny skills, appended \`${EXPLICIT_ONLY_SENTENCE}\` to their descriptions; kept their \`agents/openai.yaml\` files for Codex and kept \`disable-model-invocation: true\` in their Claude Code wrappers.
7. Replaced mirror install instructions and stale plugin framing in \`kayden-help/SKILL.md\`, \`docs/guide/01-setup.md\`, \`docs/guide/06-verify-and-ship.md\`, \`docs/guide/README.md\`, \`docs/harness/antigravity.md\`, \`docs/harness/claude-code.md\`, \`docs/harness/hermes.md\`, and \`agents/kayden-agent.md\`, folded \`make-bot-ui\`'s block-scalar YAML description into one valid quoted line, and rewrote \`[README](../../README.md)\` to \`[PSTACK-NOTICE](../../PSTACK-NOTICE.md)\`.
8. Added Spark rule-precedence headers to \`kayden-mode/SKILL.md\`, \`kayden-mode/worker.md\`, and \`agents/kayden-agent.md\` pointing to \`.agents/docs/harness/spark.md\` and \`AGENTS.md\`.
9. Marked \`make-bot-ui\` as **Needs Cursor** and \`automations/benny\` as **Needs Cursor and Slack**.
10. Preserved git executable mode (\`100755\`) dynamically read from the pinned commit for ${importedExecutables.length} files: ${execListMd}.
11. Generated short wrapper files in \`.claude/skills/<name>/SKILL.md\` that point Claude Code to \`.agents/skills/<name>/SKILL.md\`.
12. Preserved Spark-authored harness docs (${SPARK_OWNED_DOCS.map((p) => `\`${p}\``).join(", ")}) across re-imports.
13. Listed imported paths in \`.gitignore\` between \`${IMPORT_START}\` and \`${IMPORT_END}\` so personal skills stay ignored.
`;
writeFileLf(join(repoRoot, ".agents/PSTACK-NOTICE.md"), notice);

console.log(
  `Imported pstack @ ${headCommit.slice(0, 7)}: ${copiedFiles} files copied, ${skippedImages} images skipped, ${sortedSkillNames.length} skills wrapped for Claude Code, ${importedExecutables.length} executables marked 100755.`,
);
