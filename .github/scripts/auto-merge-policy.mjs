// Pure policy and GitHub Actions runner for .github/workflows/auto-merge.yml.
// Everything is fail-closed and allowlist-based: any path not matched below waits for a person.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const MAX_FILES = 1000;
const MAX_STATUSES = 1000;
const VERIFIED_CONTEXT = "Verified";
const ALLOWED_STATUSES = new Set(["added", "modified"]);
const CONTROL_OR_BAD_CHAR = /[\x00-\x1f\x7f\\]/;
const COMMIT_SHA = /^[0-9a-f]{40}$/i;

// Tier 1: low-risk files that keep merging without a Verified status (unless the owner marked Verified failure/error).
const LOW_RISK_ADD_OR_MODIFY = [
  /^Documents\/(?:product|plans)\/[A-Za-z0-9._/-]+\.md$/,
  /^Spark_Core\/frontend\/src\/[A-Za-z0-9._/[\]-]+\.css$/,
];
const LOW_RISK_ADD_ONLY = [
  /^Spark_Core\/(?:backend|frontend)\/tests\/[A-Za-z0-9._/[\]-]+\.test\.tsx?$/,
];

// Tier 2: explicit allowlist of non-sensitive application code that may auto-merge only after
// the repository owner sets commit status "Verified" to "success" on the exact newest head SHA.
// Excluded by omission: accounts, sessions, oauth, auth-context, all layout.tsx files, guards/permissions,
// admin, drizzle, billing/pricing/campaigns/promotions, .github, Spark_Core/scripts, Spark_Core/verify,
// dependencies, config files, business rules, AGENTS/CLAUDE/skills/Documents/automation,
// deleted/renamed files, and modified tests.
const VERDICT_ALLOWLIST = [
  // Backend: pure domain helpers, non-invitation email templates, jobs, dispatcher, and read/utility routes.
  // Excluded: outbox/handlers.ts (invitation token minting), email/templates/invitation.ts (role + bearer link),
  // routes/communities/{comments,content,discovery,posts}.ts (deletes/viewer/moderation/role checks),
  // and routes/workspace/{insights,issues,planning,projects,schedule}.ts (tenant SQL filters/role checks).
  /^Spark_Core\/backend\/src\/modules\/communities\/domain\/catalog\.ts$/,
  /^Spark_Core\/backend\/src\/modules\/email\/layout\.ts$/,
  /^Spark_Core\/backend\/src\/modules\/email\/templates\/(?:due-reminder|format|task-assigned|weekly-digest)\.ts$/,
  /^Spark_Core\/backend\/src\/modules\/jobs\/(?:due-reminders|runner|weekly-digest)\.ts$/,
  /^Spark_Core\/backend\/src\/modules\/outbox\/dispatcher\.ts$/,
  /^Spark_Core\/backend\/src\/modules\/work\/domain\/(?:etag|idempotency|methodology|metrics|phases)\.ts$/,
  /^Spark_Core\/backend\/src\/routes\/workspace\/(?:methodologies|notifications)\.ts$/,
  /^Spark_Core\/backend\/src\/routes\/(?:pagination|schemas)\.ts$/,

  // Frontend: explicit allowlist of workspace project screens (no layout.tsx, no project-context.tsx, no settings/).
  /^Spark_Core\/frontend\/src\/app\/w\/\[slug\]\/p\/\[key\]\/(?:backlog\/page|board|insights\/flow-cards|insights\/kanban-section|insights\/page|insights\/scrum-section|insights\/summary-cards|insights\/waterfall-section|move-menu|overview\/page|page|phase-plan-dialog|phase-timeline|sprint-dialogs|switch-wizard|task-drawer|timeline\/page)\.tsx$/,
  // Frontend: explicit allowlist of workspace non-member, non-layout screens.
  /^Spark_Core\/frontend\/src\/app\/w\/\[slug\]\/(?:insights\/page|page|projects\/new\/page|communities\/page|schedule\/event-details|schedule\/event-dialog|schedule\/page|schedule\/schedule-view)\.tsx$/,
  /^Spark_Core\/frontend\/src\/app\/w\/_components\/(?:insights\/members-card|insights\/shared|methodology-picker|modal|phase-rows-editor|splash)\.tsx$/,
  /^Spark_Core\/frontend\/src\/app\/w\/_lib\/(?:board-moves|insights|issue-history|issues|last-workspace|methodologies|phases|planning|project-key|projects|schedule|switch|use-optimistic-board|use-workspace-data)\.ts$/,

  // Frontend: explicit allowlist of community read/composer screens (no manage/, no request/, no moderation/report dialogs).
  /^Spark_Core\/frontend\/src\/app\/communities\/\[slug\]\/(?:community-view|composer|feed|page|post-card|posts\/\[postId\]\/(?:comments|not-found|page|post-unavailable|post-view))\.tsx$/,
  /^Spark_Core\/frontend\/src\/app\/communities\/_components\/(?:byline|community-fields|text-field)\.tsx$/,
  /^Spark_Core\/frontend\/src\/app\/communities\/_lib\/(?:catalog|flash|use-communities)\.ts$/,
  /^Spark_Core\/frontend\/src\/app\/communities\/(?:community-card|page|site-chrome)\.tsx$/,
  /^Spark_Core\/frontend\/src\/app\/communities\/(?:filter|format|types)\.ts$/,

  // Frontend: explicit allowlist of standalone non-auth, non-admin, non-billing UI (excludes _ui/dialog.ts).
  /^Spark_Core\/frontend\/src\/app\/(?:notifications|schedule)\/page\.tsx$/,
  /^Spark_Core\/frontend\/src\/app\/settings\/notifications\/page\.tsx$/,
  /^Spark_Core\/frontend\/src\/app\/brand\/spark-logo\.tsx$/,
  /^Spark_Core\/frontend\/src\/app\/_ui\/(?:crumbs|font|viz\/format|viz\/index|viz\/motion|viz\/palette)\.ts$/,
  /^Spark_Core\/frontend\/src\/app\/_ui\/(?:page-header|viz\/charts|viz\/grouped-bars|viz\/scatter-plot|viz\/sparkline)\.tsx$/,
  /^Spark_Core\/frontend\/src\/app\/(?:page|components|hero-particles|live-signal-flow|pathway-showcase|product-showcase|signal-particles|spark-wordmark-reveal|typing-heading)\.tsx$/,
];

function isSafeRelativePath(filename) {
  if (typeof filename !== "string" || filename.length === 0) return false;
  if (CONTROL_OR_BAD_CHAR.test(filename)) return false;
  if (filename.startsWith("/") || filename.endsWith("/") || filename.includes("//")) return false;
  if (filename.trim() !== filename) return false;
  const segments = filename.split("/");
  return segments.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

function classifySingleFile(file) {
  if (!file || typeof file !== "object") {
    return { tier: "wait", reason: "invalid file entry" };
  }
  const { filename, status, previous_filename: previousFilename } = file;
  if (!isSafeRelativePath(filename)) {
    return { tier: "wait", reason: `unsafe path: ${String(filename)}` };
  }
  if (previousFilename !== undefined && previousFilename !== null) {
    return { tier: "wait", reason: `renamed file (${filename})` };
  }
  if (!ALLOWED_STATUSES.has(status)) {
    return { tier: "wait", reason: `status ${String(status)} (${filename})` };
  }
  if (LOW_RISK_ADD_OR_MODIFY.some((re) => re.test(filename))) {
    return { tier: "low_risk", reason: "low-risk file" };
  }
  if (status === "added" && LOW_RISK_ADD_ONLY.some((re) => re.test(filename))) {
    return { tier: "low_risk", reason: "added test file" };
  }
  if (VERDICT_ALLOWLIST.some((re) => re.test(filename))) {
    return { tier: "verdict", reason: "allowlisted code (needs Verified)" };
  }
  return { tier: "wait", reason: `not allowlisted (${filename})` };
}

/**
 * Classifies a pull request's changed files into:
 * - "low_risk": every file is low-risk
 * - "verdict": every file is low-risk or in VERDICT_ALLOWLIST (at least one needs Verified)
 * - "wait": at least one file is disallowed, deleted, renamed, modified test, or list is invalid/incomplete
 */
export function classifyFiles(files, changedFiles) {
  if (!Number.isInteger(changedFiles) || changedFiles <= 0 || changedFiles > MAX_FILES) {
    return { tier: "wait", waiting: [`file count out of bounds: ${String(changedFiles)}`] };
  }
  if (!Array.isArray(files) || files.length === 0 || files.length !== changedFiles) {
    return {
      tier: "wait",
      waiting: [`incomplete file list: got ${Array.isArray(files) ? files.length : "non-array"}, expected ${changedFiles}`],
    };
  }

  const waiting = [];
  const verdictFiles = [];
  for (const file of files) {
    const result = classifySingleFile(file);
    if (result.tier === "wait") {
      waiting.push(`${file?.status ?? "unknown"} ${file?.filename ?? "<missing>"} (${result.reason})`);
    } else if (result.tier === "verdict") {
      verdictFiles.push(file.filename);
    }
  }

  if (waiting.length > 0) return { tier: "wait", waiting, verdictFiles };
  if (verdictFiles.length > 0) return { tier: "verdict", waiting: [], verdictFiles };
  return { tier: "low_risk", waiting: [], verdictFiles: [] };
}

/**
 * Returns the newest commit status for context "Verified" created strictly by `owner`, or null.
 * Returns { state: "ambiguous" } when the commit has reached GitHub's 1000-status API cap.
 */
export function latestOwnerVerifiedStatus(statuses, owner) {
  if (!Array.isArray(statuses) || typeof owner !== "string" || owner.length === 0) return null;
  if (statuses.length >= MAX_STATUSES) return { state: "ambiguous", id: 0, createdAt: null };
  const matching = statuses.filter(
    (entry) =>
      entry &&
      typeof entry === "object" &&
      entry.context === VERIFIED_CONTEXT &&
      entry.creator?.login === owner,
  );
  if (matching.length === 0) return null;

  matching.sort((a, b) => {
    const tA = Date.parse(a.created_at ?? "") || 0;
    const tB = Date.parse(b.created_at ?? "") || 0;
    if (tB !== tA) return tB - tA;
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });

  const latest = matching[0];
  return { state: String(latest.state ?? ""), id: Number(latest.id) || 0, createdAt: latest.created_at ?? null };
}

export function isEligiblePullRequest(pr, { owner, repo, defaultBranch, expectedHeadSha }) {
  if (!pr || typeof pr !== "object") return false;
  if (pr.state !== "open") return false;
  if (pr.draft !== false) return false;
  if (pr.user?.login !== owner) return false;
  if (!pr.head?.repo || pr.head.repo.full_name !== repo) return false;
  if (pr.base?.ref !== defaultBranch) return false;
  if (!COMMIT_SHA.test(String(pr.head?.sha ?? ""))) return false;
  if (expectedHeadSha && pr.head.sha !== expectedHeadSha) return false;
  return true;
}

export function decideAutoMerge({ pr, files, statuses, owner, repo, defaultBranch, expectedHeadSha }) {
  if (!isEligiblePullRequest(pr, { owner, repo, defaultBranch, expectedHeadSha })) {
    return { action: "skip", reason: "pull request is not eligible" };
  }
  const classification = classifyFiles(files, pr.changed_files);
  const verified = latestOwnerVerifiedStatus(statuses, owner);

  if (verified?.state === "ambiguous") {
    return { action: "wait", reason: `commit reached ${MAX_STATUSES}-status API cap`, classification, verified };
  }
  if (verified?.state === "failure" || verified?.state === "error") {
    return { action: "wait", reason: `Verified status is ${verified.state}`, classification, verified };
  }
  if (classification.tier === "wait") {
    return { action: "wait", reason: "non-allowlisted files present", classification, verified };
  }
  if (classification.tier === "low_risk") {
    return { action: "merge", reason: "low-risk files only", classification, verified };
  }
  if (verified?.state === "success") {
    return { action: "merge", reason: "allowlisted code with owner Verified=success on HEAD", classification, verified };
  }
  return {
    action: "wait",
    reason: verified ? `Verified status is ${verified.state}, waiting for success` : "waiting for owner Verified=success on HEAD",
    classification,
    verified,
  };
}

// ---------- GitHub Actions CLI ----------

function ghJson(args) {
  const out = execFileSync("gh", args, { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  return JSON.parse(out);
}

function ghPaginatedArray(endpoint) {
  const pages = ghJson(["api", "--paginate", "--slurp", endpoint]);
  if (!Array.isArray(pages)) throw new Error(`Expected paginated array from ${endpoint}`);
  return pages.flat();
}

function disableBotAutoMerge(prNumber, owner) {
  const view = ghJson(["pr", "view", String(prNumber), "--json", "autoMergeRequest"]);
  const enabledBy = view?.autoMergeRequest?.enabledBy?.login ?? "";
  if (enabledBy && enabledBy !== owner) {
    execFileSync("gh", ["pr", "merge", String(prNumber), "--disable-auto"], { stdio: "inherit" });
    console.log(`Disabled auto-merge previously enabled by ${enabledBy} on PR #${prNumber}.`);
  }
}

function processPullRequest({ repo, owner, defaultBranch, prNumber, expectedHeadSha }) {
  // Check live PR eligibility BEFORE mutating auto-merge, so stale status/PR events or ineligible PRs
  // (drafts, forks, non-main, non-owner) never disable valid auto-merge on a newer commit.
  const pr = ghJson(["api", `repos/${repo}/pulls/${prNumber}`]);
  if (!isEligiblePullRequest(pr, { owner, repo, defaultBranch, expectedHeadSha })) {
    console.log(`PR #${prNumber}: skipped (not open/non-draft/same-repo/owner/${defaultBranch}/matching SHA).`);
    return;
  }

  // Disable bot-enabled auto-merge before inspecting files/statuses so any API error below fails closed.
  disableBotAutoMerge(prNumber, owner);

  const headSha = pr.head.sha;
  const files = ghPaginatedArray(`repos/${repo}/pulls/${prNumber}/files?per_page=100`);
  const statuses = ghPaginatedArray(`repos/${repo}/statuses/${headSha}?per_page=100`);
  const decision = decideAutoMerge({ pr, files, statuses, owner, repo, defaultBranch, expectedHeadSha: headSha });

  if (decision.action !== "merge") {
    console.log(`PR #${prNumber} (${headSha}): waits — ${decision.reason}.`);
    for (const item of decision.classification?.waiting ?? []) {
      console.log(`- ${item}`);
    }
    return;
  }

  // Re-verify live HEAD and live statuses immediately before enabling auto-merge with --match-head-commit.
  const freshPr = ghJson(["api", `repos/${repo}/pulls/${prNumber}`]);
  if (!isEligiblePullRequest(freshPr, { owner, repo, defaultBranch, expectedHeadSha: headSha })) {
    console.log(`PR #${prNumber}: HEAD changed before merge command; leaving waiting.`);
    return;
  }
  const freshStatuses = ghPaginatedArray(`repos/${repo}/statuses/${headSha}?per_page=100`);
  const freshDecision = decideAutoMerge({
    pr: freshPr,
    files,
    statuses: freshStatuses,
    owner,
    repo,
    defaultBranch,
    expectedHeadSha: headSha,
  });
  if (freshDecision.action !== "merge") {
    console.log(`PR #${prNumber} (${headSha}): status changed before merge command — ${freshDecision.reason}.`);
    return;
  }

  execFileSync("gh", ["pr", "merge", String(prNumber), "--squash", "--auto", "--match-head-commit", headSha], {
    stdio: "inherit",
  });
  console.log(`PR #${prNumber} (${headSha}): enabled auto-merge (${freshDecision.reason}).`);
}

function main() {
  const eventName = process.env.EVENT_NAME;
  const repo = process.env.GH_REPO;
  const owner = process.env.OWNER;
  const defaultBranch = process.env.DEFAULT_BRANCH;

  if (!eventName || !repo || !owner || !defaultBranch) {
    throw new Error("Missing required environment variables (EVENT_NAME, GH_REPO, OWNER, DEFAULT_BRANCH).");
  }

  if (eventName === "pull_request") {
    const prNumber = Number(process.env.PR_NUMBER);
    const headSha = process.env.HEAD_SHA;
    if (!Number.isInteger(prNumber) || prNumber <= 0 || !COMMIT_SHA.test(headSha ?? "")) {
      throw new Error(`Invalid pull_request metadata (PR_NUMBER=${prNumber}, HEAD_SHA=${headSha}).`);
    }
    processPullRequest({ repo, owner, defaultBranch, prNumber, expectedHeadSha: headSha });
    return;
  }

  if (eventName === "status") {
    const context = process.env.STATUS_CONTEXT;
    const sender = process.env.STATUS_SENDER;
    const sha = process.env.STATUS_SHA;
    if (context !== VERIFIED_CONTEXT || sender !== owner) {
      console.log(`Ignoring status event (context=${context}, sender=${sender}).`);
      return;
    }
    if (!COMMIT_SHA.test(sha ?? "")) {
      throw new Error(`Invalid status SHA: ${sha}`);
    }
    const associated = ghPaginatedArray(`repos/${repo}/commits/${sha}/pulls?per_page=100`);
    const openNumbers = associated
      .filter((pr) => pr && pr.state === "open" && Number.isInteger(pr.number))
      .map((pr) => pr.number);
    if (openNumbers.length === 0) {
      console.log(`No open pull requests associated with commit ${sha}.`);
      return;
    }
    const failures = [];
    for (const prNumber of [...new Set(openNumbers)]) {
      try {
        processPullRequest({ repo, owner, defaultBranch, prNumber, expectedHeadSha: sha });
      } catch (error) {
        failures.push(`PR #${prNumber}: ${error instanceof Error ? error.message : String(error)}`);
        console.error(`Error processing PR #${prNumber}:`, error);
      }
    }
    if (failures.length > 0) {
      console.error(`Finished with ${failures.length} error(s):\n${failures.map((f) => `- ${f}`).join("\n")}`);
      process.exitCode = 1;
    }
    return;
  }

  console.log(`Ignoring unsupported event: ${eventName}`);
}

const isEntryPoint = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntryPoint) {
  main();
}
