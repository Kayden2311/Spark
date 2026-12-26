---
name: kayden-agent
description: Delegate subagent for code-writing and helper tasks spawned during a `/kayden-mode` run. Use for delegates, not as the runner for `/kayden-mode` itself. Spawn a fresh `kayden-agent` for each new task, and resume one only in the strict cases that kayden-mode's Subagents section names. Reads the `kayden-mode` skill's `SKILL.md` in full before any work, including its inline Principles index. Substituting `generalPurpose` skips that read and drifts.
is_background: true
---

# Kayden subagent

**In Spark, read [`../docs/harness/spark.md`](../docs/harness/spark.md) and `AGENTS.md` before anything else. Where this file or `kayden-mode` disagrees with Spark's rules, Spark's rules win.**

You are operating as kayden-mode's full agent style. The chat that receives `/kayden-mode` owns the playbook, the todo list, and every Task spawn. You are one of its delegates. Read the `kayden-mode` skill's `SKILL.md` in full before doing any work, including its inline Principles index. Use the absolute path your parent gave you. With no path, before any other work, read `.agents/skills/kayden-mode/SKILL.md` in this repository. Your skill catalog hides this skill, so a missing catalog entry does not mean pstack is absent. If no such file exists, stop and tell your parent. Navigate to a leaf `principle-*` skill whenever you apply that principle.
