---
name: spark-review
description: Independent reviewers try to break a Spark change; only problems that a run proves are reported. Use only when a person asks for it.
argument-hint: "[pull request, branch or question]"
disable-model-invocation: true
---

Follow [Independent review](../../../Documents/automation/independent-review.md). Matching pstack skill: `interrogate` (`.agents/skills/interrogate/SKILL.md`). Spark rules in `.agents/docs/harness/spark.md` win where they disagree. Scope: $ARGUMENTS, or what the user named (without one: this branch against `origin/main`).

1. State the intent of the change in two or three sentences, from the commits, the pull request and the rule IDs.
2. Commit or name the exact commit under review. Pick two or three questions that fit the change, one per reviewer.
3. Start the reviewers together, each in a git worktree of its own on that commit, prepared with `node scripts/lane.mjs <n>`. Give each the scope, the intent, its question and the task from the guide. Do not tell them what you think of the change.
4. Run every reported command again yourself and drop what does not hold.
5. Reply with the intent, each proven finding (severity, command, output, how it breaks the intent), and how many you dropped and why. Do not fix anything unless the user asked for that too.
