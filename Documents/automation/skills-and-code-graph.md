# Skills and code graphs

Three skills are part of the repository, in `.claude/skills`. They start only when someone types them in Claude Code, and each follows one document:

| Command | Does | Document |
| --- | --- | --- |
| `/spark-parallel` | Splits work over several agents, or lets them race | [Several agents at once](parallel-agents.md) |
| `/spark-review` | Lets independent reviewers try to break a change | [Independent review](independent-review.md) |
| `/spark-pr` | Opens, watches or merges a pull request, whichever was asked | [Pull requests](pull-requests.md) |

Everything else named here (`.agents/`, the rest of `.claude/`, `skills-lock.json`, `installed-skills.json`, `AGENTS.md`) is ignored by git. It exists only on the computer of whoever installed it, and a fresh clone does not have it. The shared entry point for people and agents is [CLAUDE.md](../../CLAUDE.md).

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
