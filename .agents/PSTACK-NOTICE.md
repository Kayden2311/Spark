# pstack notice

These agent skills, guides, agents, and dormant automations are imported from pstack by Lauren Tan under the MIT License (see [PSTACK-LICENSE](PSTACK-LICENSE)).

- Original author: Lauren Tan ([cursor/plugins/pstack](https://github.com/cursor/plugins/tree/main/pstack))
- Import source: [https://github.com/backnotprop/pstack](https://github.com/backnotprop/pstack) at commit `8b6f0a1f7f2bb11009816b76701f03ed5ebb56c7`
- Imported by: `Spark_Core/scripts/import-pstack.mjs`

`kayden-` is the name of Spark's copy, not a claim to have written pstack.

## Changes made by Spark's import script

1. Copied `skills/`, `docs/`, `agents/`, and `automations/` into `.agents/`, excluding picture files and mirror root files/advertising (`mirror-assets/`, `assets/`, `MIRROR.md`, `SYNC-LOG.md`, `README.md`, `.cursor-plugin/`, `plugin.json`).
2. Removed markdown image embeds pointing to excluded `./images/*` files in `.agents/docs/guide/*.md`.
3. Rewrote `[README](../../README.md)` in `.agents/skills/kayden-help/SKILL.md` to `[PSTACK-NOTICE](../../PSTACK-NOTICE.md)`.
4. Renamed paths and text from `poteto-mode`, `poteto-help`, `poteto-agent` to `kayden-mode`, `kayden-help`, `kayden-agent`; headings `Poteto mode`, `Poteto help`, `Poteto subagent` to `Kayden mode`, `Kayden help`, `Kayden subagent`; and the trigger word in `kayden-mode`'s description (`poteto` to `kayden`).
5. Removed `disable-model-invocation: true` from `SKILL.md` frontmatter inside `.agents/` (because it hides skills from Antigravity) and appended `Use only when a person or another skill asks for it.` to those descriptions. Kept `agents/openai.yaml` unchanged for Codex.
6. Generated short wrapper files in `.claude/skills/<name>/SKILL.md` that point Claude Code to `.agents/skills/<name>/SKILL.md`, keeping `disable-model-invocation: true` where upstream had it.
7. Listed imported paths in `.gitignore` between `# pstack-import:start` and `# pstack-import:end` so personal skills stay ignored.
