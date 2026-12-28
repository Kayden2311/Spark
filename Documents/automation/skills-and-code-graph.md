# AI tools, skills and code graphs

Every AI tool works from the same instructions and passes the same checks. What a tool loads by itself differs:

| Tool | Loads by itself | Skills |
| --- | --- | --- |
| Codex | `AGENTS.md`, from the root down to the folder it starts in; 32 KiB together | `.agents/skills`, for example `$spark-review` |
| Antigravity | `AGENTS.md` in the opened folder and the folders above it, not below; 24,000 bytes per file | `.agents/skills` |
| Claude Code | `CLAUDE.md`, which loads `AGENTS.md` | `.claude/skills`, for example `/spark-review` |
| Another tool | Perhaps nothing: begin with "Read AGENTS.md first" | The documents below |

So open the root of the repository, not `Spark_Core`. Write a rule for everyone in [AGENTS.md](../../AGENTS.md); a file for one tool holds only what concerns that tool.

Three Spark-specific skills stay alongside the imported pstack skills (60 skills from pstack renamed with `kayden-` where upstream used `poteto-`; see [`.agents/PSTACK-NOTICE.md`](../../.agents/PSTACK-NOTICE.md)). Each Spark skill follows one document, which works without the skill too:

| Skill | Does | Document / playbook |
| --- | --- | --- |
| `spark-parallel` | Splits work over several agents, or lets them race | [Several agents at once](parallel-agents.md); matches `.agents/skills/swarm/SKILL.md` and `.agents/skills/arena/SKILL.md` |
| `spark-review` | Lets independent reviewers try to break a change | [Independent review](independent-review.md); matches `.agents/skills/interrogate/SKILL.md` |
| `spark-pr` | Opens, watches or merges a pull request, whichever was asked | [Pull requests](pull-requests.md); matches `.agents/skills/kayden-mode/playbooks/opening-a-pr.md`, `babysit.md`, and `shipping.md` |

For work of more than one step, use `kayden-mode` (`.agents/skills/kayden-mode/SKILL.md`), which reads [`.agents/docs/harness/spark.md`](../../.agents/docs/harness/spark.md) first so Spark's rules win. `make-bot-ui` needs Cursor and `.agents/automations/benny/` needs Cursor and Slack, so neither runs in Spark.

**One source in `.agents`.** All 60 imported pstack skills live once in `.agents/skills/<name>/` (with no `disable-model-invocation` in frontmatter, because that hides a skill from Antigravity). Each gets a short wrapper in `.claude/skills/<name>/SKILL.md` pointing Claude Code to `.agents/skills/<name>/SKILL.md`. `kayden-mode` may load implicitly across all three tools for multi-step work; `setup-pstack` and the other 58 imported skills are explicit-only (`Use only when a person or another skill asks for it.`, `disable-model-invocation: true` in Claude wrappers, and `allow_implicit_invocation: false` in `agents/openai.yaml` for Codex). The three `spark-*` skills keep matching copies in `.agents/skills/` and `.claude/skills/`, with Claude-only settings (`argument-hint`, `disable-model-invocation`) only in `.claude/`. `pnpm check:docs` checks every pair, link, frontmatter setting, executable bit, and `poteto` reference, plus that `CLAUDE.md` loads `AGENTS.md` and `AGENTS.md` stays within what every tool reads.

Harness adapters live in `.agents/docs/harness/`: `antigravity.md`, `claude-code.md`, `codex.md`, `hermes.md`, and `spark.md`.

**What this does and does not give.** Every tool gets the same rules, and nothing reaches `main` with a red check. [How the AI tools compare](agent-parity.md) records what Antigravity and Claude Code did with the same prompts. Models still differ in judgment: one may need more attempts, or miss what no check covers. The entries marked "Review" in `AGENTS.md` are where that matters, so look there first, and let a second tool review a high-risk change.

Everything else named here (the rest of `.agents/` and `.claude/`, `.codex/`, `skills-lock.json`, `installed-skills.json`) is ignored by git. It exists only on the computer of whoever installed it, and a fresh clone does not have it. A Markdown file in `.agents/rules` needs a `trigger` in its frontmatter, or Antigravity leaves it out without saying so.

Backend and workflow skills live in `.agents/skills` and are recorded with file hashes in `installed-skills.json`. UI and design skills (`ui-ux-pro-max`, `design`, `brand`, `design-system`, `ui-styling`, `banner-design`, `slides`, `ponytail*`) are also in `.agents/skills`, and `.claude/skills` holds frontend taste skills; these are tracked in the root `skills-lock.json`, not in `installed-skills.json`. Use only the skill relevant to the current task:

- PostgreSQL guidance for schemas, migrations, RLS, queries, and database performance.
- Node.js patterns for Fastify backend work.
- API design guidance for REST contracts.
- Systematic debugging for failures and unexpected behavior.
- GitHub Actions templates for CI work.
- Trailmark and diagramming tools for source-derived impact or dependency questions.

Skills are development aids, not runtime dependencies. Third-party examples must not replace the selected Spark architecture.

No import or cycle gate is configured yet (Dependency Cruiser is a candidate; add it only with a real architecture test). Use Trailmark only when a concrete call-flow, data-flow, or blast-radius question justifies it. Record the tool version, source snapshot, command, scope, parse failures, and unresolved dynamic edges. A graph cannot prove authorization, exploitability, ACID behavior, or test success.

Do not add another graph database, indexer, or MCP service without a measured need.
