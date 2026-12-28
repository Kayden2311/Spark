import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  classifyFiles,
  decideAutoMerge,
  isEligiblePullRequest,
  latestOwnerVerifiedStatus,
} from "../../../.github/scripts/auto-merge-policy.mjs";

const WORKFLOW_PATH = resolve(import.meta.dirname, "../../../.github/workflows/auto-merge.yml");

function checkWorkflowConcurrency(yaml: string): string[] {
  const errors: string[] = [];
  if (/^concurrency:/m.test(yaml)) {
    errors.push("concurrency must be scoped to the auto-merge job, not workflow level");
  }
  const jobStart = yaml.search(/^  auto-merge:\n/m);
  if (jobStart === -1) {
    return ["missing auto-merge job"];
  }
  const rest = yaml.slice(jobStart + "  auto-merge:\n".length);
  const nextJob = rest.search(/^  [a-z0-9_-]+:/m);
  const jobBody = nextJob === -1 ? rest : rest.slice(0, nextJob);
  const concurrencyMatch = jobBody.match(/^    concurrency:\n((?:      .*\n?)+)/m);
  if (!concurrencyMatch) {
    return ["missing job-level concurrency block"];
  }
  const block = concurrencyMatch[1] ?? "";
  if (!/^      group:\s*auto-merge\s*$/m.test(block)) {
    errors.push("job concurrency must use group: auto-merge");
  }
  if (!/^      queue:\s*max\s*$/m.test(block)) {
    errors.push("job concurrency must set queue: max");
  }
  if (/^      cancel-in-progress:\s*true\s*$/m.test(block)) {
    errors.push("job concurrency must not set cancel-in-progress: true");
  }
  if (!/^      cancel-in-progress:\s*false\s*$/m.test(block)) {
    errors.push("job concurrency must set cancel-in-progress: false");
  }
  return errors;
}

const OWNER = "Kayden2311";
const REPO = "Kayden2311/Spark";
const DEFAULT_BRANCH = "main";
const SHA_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SHA_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function makePr(overrides: Record<string, unknown> = {}) {
  return {
    state: "open",
    draft: false,
    user: { login: OWNER },
    head: { sha: SHA_A, repo: { full_name: REPO } },
    base: { ref: DEFAULT_BRANCH },
    changed_files: 1,
    ...overrides,
  };
}

function makeStatus(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    context: "Verified",
    state: "success",
    creator: { login: OWNER },
    created_at: "2026-12-26T19:00:00Z",
    ...overrides,
  };
}

describe("classifyFiles", () => {
  it("classifies low-risk docs, CSS, and newly added tests as low_risk", () => {
    const files = [
      { status: "added", filename: "Documents/plans/2026-12-27-example.md" },
      { status: "modified", filename: "Documents/product/module-map.md" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/globals.css" },
      { status: "added", filename: "Spark_Core/backend/tests/new-feature.test.ts" },
      { status: "added", filename: "Spark_Core/frontend/tests/new-ui.test.tsx" },
    ];
    expect(classifyFiles(files, files.length).tier).toBe("low_risk");
  });

  it("classifies allowlisted non-sensitive application code as verdict", () => {
    const files = [
      { status: "modified", filename: "Spark_Core/frontend/src/app/w/[slug]/p/[key]/board.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/w/[slug]/p/[key]/insights/page.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/w/[slug]/schedule/schedule-view.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/_ui/viz/charts.tsx" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/workspace/methodologies.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/modules/work/domain/metrics.ts" },
      { status: "added", filename: "Spark_Core/frontend/tests/board-fix.test.tsx" },
    ];
    expect(classifyFiles(files, files.length).tier).toBe("verdict");
  });

  it("moves outbox, jobs, notifications routes, components.tsx, and audited auth/delete/role files to wait", () => {
    const movedToWait = [
      { status: "modified", filename: "Spark_Core/backend/src/modules/outbox/dispatcher.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/modules/jobs/runner.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/modules/jobs/due-reminders.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/modules/jobs/weekly-digest.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/workspace/notifications.ts" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/components.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/communities/[slug]/posts/[postId]/not-found.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/communities/[slug]/feed.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/communities/[slug]/posts/[postId]/comments.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/communities/[slug]/posts/[postId]/post-view.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/communities/[slug]/community-view.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/w/_lib/planning.ts" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/w/[slug]/projects/new/page.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/w/[slug]/communities/page.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/notifications/page.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/settings/notifications/page.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/schedule/page.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/w/[slug]/schedule/event-details.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/w/[slug]/p/[key]/backlog/page.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/w/[slug]/p/[key]/timeline/page.tsx" },
    ];
    for (const file of movedToWait) {
      expect(classifyFiles([file], 1).tier, `expected wait for ${file.status} ${file.filename}`).toBe("wait");
    }
  });

  it("blocks wildcard layout/template/route paths and sensitive backend files removed from the allowlist", () => {
    const blocked = [
      { status: "added", filename: "Spark_Core/frontend/src/app/w/[slug]/p/[key]/insights/layout.tsx" },
      { status: "added", filename: "Spark_Core/frontend/src/app/w/[slug]/p/[key]/insights/template.tsx" },
      { status: "added", filename: "Spark_Core/frontend/src/app/w/[slug]/schedule/layout.tsx" },
      { status: "added", filename: "Spark_Core/frontend/src/app/w/_components/insights/layout.tsx" },
      { status: "added", filename: "Spark_Core/frontend/src/app/_ui/layout.tsx" },
      { status: "added", filename: "Spark_Core/frontend/src/app/_ui/auth-context.tsx" },
      { status: "added", filename: "Spark_Core/frontend/src/app/_ui/admin/panel.tsx" },
      { status: "added", filename: "Spark_Core/frontend/src/app/_ui/billing/checkout.tsx" },
      { status: "added", filename: "Spark_Core/frontend/src/app/_ui/route.ts" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/_ui/dialog.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/modules/outbox/handlers.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/modules/email/templates/invitation.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/communities/comments.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/communities/content.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/communities/discovery.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/communities/posts.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/workspace/insights.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/workspace/issues.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/workspace/planning.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/workspace/projects.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/workspace/schedule.ts" },
    ];
    for (const file of blocked) {
      expect(classifyFiles([file], 1).tier, `expected wait for ${file.status} ${file.filename}`).toBe("wait");
    }
  });

  it("waits on every sensitive area, renamed/deleted files, and modified tests", () => {
    const mustWait = [
      { status: "modified", filename: "Documents/business/accounts.md" },
      { status: "modified", filename: "Documents/automation/pull-requests.md" },
      { status: "modified", filename: "AGENTS.md" },
      { status: "modified", filename: "CLAUDE.md" },
      { status: "modified", filename: ".agents/skills/spark-pr/SKILL.md" },
      { status: "modified", filename: ".claude/skills/spark-pr/SKILL.md" },
      { status: "modified", filename: ".github/workflows/auto-merge.yml" },
      { status: "modified", filename: "Spark_Core/scripts/check-docs.mjs" },
      { status: "modified", filename: "Spark_Core/verify/journeys.mjs" },
      { status: "modified", filename: "Spark_Core/package.json" },
      { status: "modified", filename: "Spark_Core/pnpm-lock.yaml" },
      { status: "modified", filename: "Spark_Core/backend/tsconfig.json" },
      { status: "modified", filename: "Spark_Core/backend/drizzle/0045_new.sql" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/auth-context.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/admin/layout.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/w/[slug]/layout.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/w/[slug]/p/[key]/layout.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/billing/page.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/pricing/page.tsx" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/admin/reports.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/auth.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/workspace/guard.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/routes/workspace/members.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/modules/email/templates/password-reset.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/modules/email/templates/verify-email.ts" },
      { status: "modified", filename: "Spark_Core/backend/src/modules/outbox/account-emails.ts" },
      { status: "modified", filename: "Spark_Core/frontend/tests/existing.test.tsx" },
      { status: "removed", filename: "Spark_Core/frontend/src/app/globals.css" },
      { status: "renamed", filename: "Documents/plans/a.md", previous_filename: "Documents/plans/b.md" },
      { status: "modified", filename: "Documents/plans/../business/accounts.md" },
      { status: "modified", filename: "Documents/plans/bad\n.md" },
      { status: "added", filename: "Documents/plans/new.md", previous_filename: "Documents/plans/old.md" },
    ];
    for (const file of mustWait) {
      expect(classifyFiles([file], 1).tier, `expected wait for ${file.status} ${file.filename}`).toBe("wait");
    }
  });

  it("fails closed when file count is zero, >1000, or mismatched", () => {
    const file = { status: "modified", filename: "Documents/plans/a.md" };
    expect(classifyFiles([], 0).tier).toBe("wait");
    expect(classifyFiles([file], 2).tier).toBe("wait");
    expect(classifyFiles([file], 1001).tier).toBe("wait");
  });

  it("always waits for PR #17 files", () => {
    const pr17 = [
      { status: "modified", filename: "Documents/business/accounts.md" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/admin/layout.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/auth-context.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/invitations/accept/page.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/onboarding/page.tsx" },
      { status: "modified", filename: "Spark_Core/frontend/src/app/w/[slug]/layout.tsx" },
      { status: "added", filename: "Spark_Core/frontend/tests/auth-session-errors.test.tsx" },
    ];
    expect(classifyFiles(pr17, pr17.length).tier).toBe("wait");
  });
});

describe("latestOwnerVerifiedStatus", () => {
  it("ignores statuses from other contexts or non-owner creators", () => {
    const statuses = [
      makeStatus({ id: 10, creator: { login: "stranger" }, state: "success" }),
      makeStatus({ id: 11, context: "Other", state: "success" }),
    ];
    expect(latestOwnerVerifiedStatus(statuses, OWNER)).toBeNull();
  });

  it("uses the newest status by timestamp then id", () => {
    const statuses = [
      makeStatus({ id: 1, state: "success", created_at: "2026-12-26T19:00:00Z" }),
      makeStatus({ id: 2, state: "failure", created_at: "2026-12-26T19:00:00Z" }),
    ];
    expect(latestOwnerVerifiedStatus(statuses, OWNER)?.state).toBe("failure");
  });

  it("fails closed when the commit reaches the 1000-status API cap", () => {
    const statuses = Array.from({ length: 1000 }, (_, i) => makeStatus({ id: i + 1 }));
    expect(latestOwnerVerifiedStatus(statuses, OWNER)?.state).toBe("ambiguous");
  });
});

describe("isEligiblePullRequest & decideAutoMerge", () => {
  it("rejects drafts, forks, non-main targets, non-owner PRs, and stale SHAs", () => {
    const opts = { owner: OWNER, repo: REPO, defaultBranch: DEFAULT_BRANCH, expectedHeadSha: SHA_A };
    expect(isEligiblePullRequest(makePr(), opts)).toBe(true);
    expect(isEligiblePullRequest(makePr({ draft: true }), opts)).toBe(false);
    expect(isEligiblePullRequest(makePr({ state: "closed" }), opts)).toBe(false);
    expect(isEligiblePullRequest(makePr({ user: { login: "other" } }), opts)).toBe(false);
    expect(isEligiblePullRequest(makePr({ head: { sha: SHA_A, repo: { full_name: "fork/Spark" } } }), opts)).toBe(false);
    expect(isEligiblePullRequest(makePr({ head: { sha: SHA_A, repo: null } }), opts)).toBe(false);
    expect(isEligiblePullRequest(makePr({ base: { ref: "feature" } }), opts)).toBe(false);
    expect(isEligiblePullRequest(makePr({ head: { sha: SHA_B, repo: { full_name: REPO } } }), opts)).toBe(false);
  });

  it("keeps low-risk PRs merging without Verified, but stops if owner sets Verified failure", () => {
    const files = [{ status: "modified", filename: "Spark_Core/frontend/src/app/globals.css" }];
    const base = { pr: makePr(), files, owner: OWNER, repo: REPO, defaultBranch: DEFAULT_BRANCH, expectedHeadSha: SHA_A };
    expect(decideAutoMerge({ ...base, statuses: [] }).action).toBe("merge");
    expect(decideAutoMerge({ ...base, statuses: [makeStatus({ state: "failure" })] }).action).toBe("wait");
  });

  it("merges verdict-tier code only when owner Verified=success is newest on HEAD", () => {
    const files = [{ status: "modified", filename: "Spark_Core/frontend/src/app/w/[slug]/p/[key]/board.tsx" }];
    const base = { pr: makePr(), files, owner: OWNER, repo: REPO, defaultBranch: DEFAULT_BRANCH, expectedHeadSha: SHA_A };
    expect(decideAutoMerge({ ...base, statuses: [] }).action).toBe("wait");
    expect(decideAutoMerge({ ...base, statuses: [makeStatus({ state: "pending" })] }).action).toBe("wait");
    expect(decideAutoMerge({ ...base, statuses: [makeStatus({ state: "success", creator: { login: "stranger" } })] }).action).toBe("wait");
    expect(decideAutoMerge({ ...base, statuses: [makeStatus({ state: "success" })] }).action).toBe("merge");
    expect(
      decideAutoMerge({
        ...base,
        statuses: [
          makeStatus({ id: 1, state: "success", created_at: "2026-12-26T19:00:00Z" }),
          makeStatus({ id: 2, state: "failure", created_at: "2026-12-26T19:01:00Z" }),
        ],
      }).action,
    ).toBe("wait");
  });
});

describe("auto-merge workflow concurrency", () => {
  it("keeps queue: max and cancel-in-progress: false on the auto-merge job", () => {
    const yaml = readFileSync(WORKFLOW_PATH, "utf8").replace(/\r\n/g, "\n");
    expect(checkWorkflowConcurrency(yaml)).toEqual([]);
  });

  it("rejects missing queue: max or cancel-in-progress: true", () => {
    const missingQueue = [
      "jobs:",
      "  auto-merge:",
      "    concurrency:",
      "      group: auto-merge",
      "      cancel-in-progress: false",
      "",
    ].join("\n");
    expect(checkWorkflowConcurrency(missingQueue)).toContain("job concurrency must set queue: max");

    const cancelTrue = [
      "jobs:",
      "  auto-merge:",
      "    concurrency:",
      "      group: auto-merge",
      "      queue: max",
      "      cancel-in-progress: true",
      "",
    ].join("\n");
    expect(checkWorkflowConcurrency(cancelTrue)).toContain("job concurrency must not set cancel-in-progress: true");
  });
});
