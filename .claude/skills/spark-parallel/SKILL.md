---
name: spark-parallel
description: Split one Spark task over several agents, or let them race on one design, without them getting in each other's way. Use only when a person asks for it.
argument-hint: "<task>"
disable-model-invocation: true
---

Follow [Several agents at once](../../../Documents/automation/parallel-agents.md). Matching pstack skills: `swarm` (`.agents/skills/swarm/SKILL.md`, read directly in Antigravity because of built-in `/swarm`) and `arena` (`.agents/skills/arena/SKILL.md`). Spark rules in `.agents/docs/harness/spark.md` win where they disagree. Task: $ARGUMENTS (or what the user asked for)

1. Pick the shape. If one agent is the better choice, say why and do the work yourself.
2. Show the plan first: the parts, the files of each part, who writes migrations, how each part is checked, the number of agents. Start when the user agrees, or at once when they already named the number.
3. Commit what the agents need to start from. Start them in one message, each in a git worktree of its own that begins with checking out that commit and running `node scripts/lane.mjs <n>`.
4. Do the lead's part of the guide. Remove the worktrees and branches you created.
5. Reply with a table of the parts and their results, what you changed yourself, and every gap.
