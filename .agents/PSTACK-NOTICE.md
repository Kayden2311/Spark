# pstack notice

These agent skills, guides, agents, and dormant automations are imported from pstack by Lauren Tan under the MIT License (see [PSTACK-LICENSE](PSTACK-LICENSE)).

- Original author: Lauren Tan ([cursor/plugins/pstack](https://github.com/cursor/plugins/tree/main/pstack))
- Import source: [https://github.com/backnotprop/pstack](https://github.com/backnotprop/pstack) at commit `8b6f0a1f7f2bb11009816b76701f03ed5ebb56c7`
- Imported by: `Spark_Core/scripts/import-pstack.mjs`

`kayden-` is the name of Spark's copy, not a claim to have written pstack.

## Changes made by Spark's import script

1. Copied `skills/`, `docs/`, `agents/`, and `automations/` into `.agents/`, excluding picture files and mirror root files/advertising (`mirror-assets/`, `assets/`, `MIRROR.md`, `SYNC-LOG.md`, `README.md`, `.cursor-plugin/`, `plugin.json`). Kept all 443 `statechart` test corpus files.
2. Removed markdown image embeds pointing to excluded `./images/*` files in `.agents/docs/guide/*.md`.
3. Renamed paths and text from `poteto-mode`, `poteto-help`, `poteto-agent` to `kayden-mode`, `kayden-help`, `kayden-agent`; headings `Poteto mode`, `Poteto help`, `Poteto subagent` to `Kayden mode`, `Kayden help`, `Kayden subagent`; and the trigger word in `kayden-mode`'s description (`poteto` to `kayden`).
4. Made `kayden-mode` implicitly usable in all three tools for multi-step work in Spark (no explicit-only sentence, no `disable-model-invocation` in Claude wrapper, `allow_implicit_invocation: true` in `agents/openai.yaml`).
5. Made `setup-pstack` explicit-only in all three tools (added `Use only when a person or another skill asks for it.`, added `disable-model-invocation: true` in Claude wrapper, generated `agents/openai.yaml` with `allow_implicit_invocation: false`).
6. Removed `disable-model-invocation: true` from all `SKILL.md` frontmatter inside `.agents/` (because it hides skills from Antigravity). For the other 58 imported skills and the 3 dormant Benny skills, appended `Use only when a person or another skill asks for it.` to their descriptions; kept their `agents/openai.yaml` files for Codex and kept `disable-model-invocation: true` in their Claude Code wrappers.
7. Replaced mirror install instructions and stale plugin framing in `kayden-help/SKILL.md`, `docs/guide/01-setup.md`, `docs/guide/06-verify-and-ship.md`, `docs/guide/README.md`, `docs/harness/antigravity.md`, `docs/harness/claude-code.md`, `docs/harness/hermes.md`, and `agents/kayden-agent.md`, folded `make-bot-ui`'s block-scalar YAML description into one valid quoted line, and rewrote `[README](../../README.md)` to `[PSTACK-NOTICE](../../PSTACK-NOTICE.md)`.
8. Added Spark rule-precedence headers to `kayden-mode/SKILL.md`, `kayden-mode/worker.md`, and `agents/kayden-agent.md` pointing to `.agents/docs/harness/spark.md` and `AGENTS.md`.
9. Marked `make-bot-ui` as **Needs Cursor** and `automations/benny` as **Needs Cursor and Slack**.
10. Preserved git executable mode (`100755`) dynamically read from the pinned commit for 5 files: `.agents/skills/kayden-mode/scripts/watch-pr/watch-pr`, `.agents/skills/kayden-mode/scripts/worktree-audit.sh`, `.agents/skills/show-me-your-work/scripts/log.sh`, `.agents/skills/statechart/scripts/statechart`, `.agents/skills/statechart/scripts/test/java.ts`.
11. Generated short wrapper files in `.claude/skills/<name>/SKILL.md` that point Claude Code to `.agents/skills/<name>/SKILL.md`.
12. Preserved Spark-authored harness docs (`.agents/docs/harness/codex.md`, `.agents/docs/harness/spark.md`) across re-imports.
13. Listed imported paths in `.gitignore` between `# pstack-import:start` and `# pstack-import:end` so personal skills stay ignored.
