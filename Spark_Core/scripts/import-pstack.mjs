// Imports the pinned pstack mirror into .agents (single source) with short Claude Code wrappers in .claude/skills.
// Usage from Spark_Core: node scripts/import-pstack.mjs <path-to-pstack-mirror>
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const renameText = (text, destRelPath) => {
  let out = text
    .replaceAll("poteto-mode", "kayden-mode")
    .replaceAll("poteto-help", "kayden-help")
    .replaceAll("poteto-agent", "kayden-agent")
    .replaceAll("Poteto mode", "Kayden mode")
    .replaceAll("Poteto help", "Kayden help")
    .replaceAll("Poteto subagent", "Kayden subagent");
  if (destRelPath === ".agents/skills/kayden-mode/SKILL.md") {
    out = out
      .replace("poteto's agent style", "kayden's agent style")
      .replace("Use for poteto,", "Use for kayden,");
  }
  if (destRelPath === ".agents/skills/kayden-help/SKILL.md") {
    out = out.replace("[README](../../README.md)", "[PSTACK-NOTICE](../../PSTACK-NOTICE.md)");
  }
  if (/^agents\/docs\/guide\/.*\.md$/.test(destRelPath.slice(1))) {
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

const transformSkillFrontmatter = (text, relPath) => {
  const match = text.match(/^---\n([\s\S]*?)\n---(\n[\s\S]*)?$/);
  if (!match) throw new Error(`Missing YAML frontmatter in ${relPath}`);
  const fmLines = match[1].split("\n");
  const body = match[2] ?? "";
  let hadDisable = false;
  const keptLines = [];
  let descriptionLine = "";

  for (const line of fmLines) {
    if (/^disable-model-invocation:\s*true\s*$/.test(line)) {
      hadDisable = true;
      continue;
    }
    if (/^disable-model-invocation:/.test(line)) {
      throw new Error(`Unexpected disable-model-invocation value in ${relPath}: ${line}`);
    }
    if (/^description:/.test(line)) {
      descriptionLine = line;
    }
    keptLines.push(line);
  }

  if (!descriptionLine) throw new Error(`Missing description in ${relPath}`);
  const finalDescription = hadDisable ? appendDescriptionSentence(descriptionLine, EXPLICIT_ONLY_SENTENCE) : descriptionLine;
  const updatedFm = keptLines.map((line) => (line === descriptionLine ? finalDescription : line)).join("\n");

  return {
    text: `---\n${updatedFm}\n---${body}`,
    descriptionLine: finalDescription,
    explicitOnly: hadDisable,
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

// Remove only previously imported paths recorded between the .gitignore markers so personal skills stay untouched.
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

const topLevelSkills = new Map();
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
    const destAbs = join(repoRoot, destRel);
    let content = renameText(readLf(srcFile), destRel);

    const isSkillFile = /^skills\/[^/]+\/SKILL\.md$/.test(relFromSrc) || /^automations\/benny\/skills\/[^/]+\/SKILL\.md$/.test(relFromSrc);
    if (isSkillFile) {
      const transformed = transformSkillFrontmatter(content, relFromSrc);
      content = transformed.text;
      const topLevelMatch = destRel.match(/^\.agents\/skills\/([^/]+)\/SKILL\.md$/);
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

    writeFileLf(destAbs, content);
    copiedFiles += 1;
  }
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

// Copy LICENSE verbatim and write attribution/changes notice.
writeFileLf(join(repoRoot, ".agents/PSTACK-LICENSE"), readLf(join(srcRoot, "LICENSE")));
const notice = `# pstack notice

These agent skills, guides, agents, and dormant automations are imported from pstack by Lauren Tan under the MIT License (see [PSTACK-LICENSE](PSTACK-LICENSE)).

- Original author: Lauren Tan ([cursor/plugins/pstack](${UPSTREAM_REPO}))
- Import source: [${MIRROR_REPO}](${MIRROR_REPO}) at commit \`${PINNED_COMMIT}\`
- Imported by: \`Spark_Core/scripts/import-pstack.mjs\`

\`kayden-\` is the name of Spark's copy, not a claim to have written pstack.

## Changes made by Spark's import script

1. Copied \`skills/\`, \`docs/\`, \`agents/\`, and \`automations/\` into \`.agents/\`, excluding picture files and mirror root files/advertising (\`mirror-assets/\`, \`assets/\`, \`MIRROR.md\`, \`SYNC-LOG.md\`, \`README.md\`, \`.cursor-plugin/\`, \`plugin.json\`).
2. Removed markdown image embeds pointing to excluded \`./images/*\` files in \`.agents/docs/guide/*.md\`.
3. Rewrote \`[README](../../README.md)\` in \`.agents/skills/kayden-help/SKILL.md\` to \`[PSTACK-NOTICE](../../PSTACK-NOTICE.md)\`.
4. Renamed paths and text from \`poteto-mode\`, \`poteto-help\`, \`poteto-agent\` to \`kayden-mode\`, \`kayden-help\`, \`kayden-agent\`; headings \`Poteto mode\`, \`Poteto help\`, \`Poteto subagent\` to \`Kayden mode\`, \`Kayden help\`, \`Kayden subagent\`; and the trigger word in \`kayden-mode\`'s description (\`poteto\` to \`kayden\`).
5. Removed \`disable-model-invocation: true\` from \`SKILL.md\` frontmatter inside \`.agents/\` (because it hides skills from Antigravity) and appended \`${EXPLICIT_ONLY_SENTENCE}\` to those descriptions. Kept \`agents/openai.yaml\` unchanged for Codex.
6. Generated short wrapper files in \`.claude/skills/<name>/SKILL.md\` that point Claude Code to \`.agents/skills/<name>/SKILL.md\`, keeping \`disable-model-invocation: true\` where upstream had it.
7. Listed imported paths in \`.gitignore\` between \`${IMPORT_START}\` and \`${IMPORT_END}\` so personal skills stay ignored.
`;
writeFileLf(join(repoRoot, ".agents/PSTACK-NOTICE.md"), notice);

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

console.log(
  `Imported pstack @ ${headCommit.slice(0, 7)}: ${copiedFiles} files copied, ${skippedImages} images skipped, ${sortedSkillNames.length} skills wrapped for Claude Code.`,
);
