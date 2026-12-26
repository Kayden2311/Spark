# AI tools, skills and code graphs

Every AI tool works from the same instructions and passes the same checks. What a tool loads by itself differs:

| Tool | Loads by itself | Skills |
| --- | --- | --- |
| Codex | `AGENTS.md`, from the root down to the folder it starts in; 32 KiB together | `.agents/skills`, for example `$spark-review` |
| Antigravity | `AGENTS.md` in the opened folder and the folders above it, not below; 24,000 bytes per file | `.agents/skills` |
| Claude Code | `CLAUDE.md`, which loads `AGENTS.md` | `.claude/skills`, for example `/spark-review` |
| Another tool | Perhaps nothing: begin with "Read AGENTS.md first" | The documents below |

So open the root of the repository, not `Spark_Core`. Write a rule for everyone in [AGENTS.md](../../AGENTS.md); a file for one tool holds only what concerns that tool.

Three skills are part of the repository. Each follows one document, which works without the skill too:

| Skill | Does | Document |
| --- | --- | --- |
| `spark-parallel` | Splits work over several agents, or lets them race | [Several agents at once](parallel-agents.md) |
| `spark-review` | Lets independent reviewers try to break a change | [Independent review](independent-review.md) |
| `spark-pr` | Opens, watches or merges a pull request, whichever was asked | [Pull requests](pull-requests.md) |

They exist twice, because the tools look in different folders. Only the copy in `.claude` holds the settings `argument-hint` and `disable-model-invocation`: the second one hides a skill from Antigravity altogether. `pnpm check:docs` fails when the copies say something different, when `CLAUDE.md` stops loading `AGENTS.md`, or when `AGENTS.md` grows past what every tool reads.

**What this does and does not give.** Every tool gets the same rules, and nothing reaches `main` with a red check. Models still differ in judgment: one may need more attempts, or miss what no check covers. The entries marked "Review" in `AGENTS.md` are where that matters, so look there first, and let a second tool review a high-risk change.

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
