# pstack in Codex

pstack skills use Cursor names. This reference maps Cursor names to OpenAI Codex using the official OpenAI Codex documentation (fetched on 2026-12-26). Codex CLI is not installed on the owner's computer yet, so nothing below has been verified in a live Codex session. Items that are absent or not confirmed in the official docs are marked **missing** or **unverified**.

These skills are already in this repository under `.agents/skills/`. Codex reads them directly without installing a plugin. Read [`spark.md`](spark.md) first for Spark's overrides.

Sources:

- [`AGENTS.md` discovery](https://learn.chatgpt.com/docs/agent-configuration/agents-md)
- [Build skills](https://learn.chatgpt.com/docs/build-skills)
- [Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)
- [Models](https://learn.chatgpt.com/docs/models)
- [Developer commands (CLI)](https://learn.chatgpt.com/docs/developer-commands?surface=cli)
- [Scheduled tasks (Automations)](https://learn.chatgpt.com/docs/automations?surface=app)

## Tools

| Cursor | Codex |
| --- | --- |
| `Task` | Delegate via subagents when asked or when `AGENTS.md`/skill instructions request it ([Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)). Exact internal tool name and schema (such as `spawn_agent` parameters): **unverified** (Codex CLI is not installed here). |
| `AskQuestion` | **Unverified / no documented structured-question tool.** Ask the user in plain text with numbered options. |
| Open a todolist, or copy steps into the todolist tool | **Unverified / no documented checklist tool.** Keep the checklist in your reply and update it at each phase. `/goal` tracks a single task goal, not a step list. |
| Run another pstack skill (`/name` or "the **name** skill") | Read `.agents/skills/<name>/SKILL.md` and follow it. For users invoking a skill in Codex CLI or IDE, write `/skills` or `$<name>`. |
| `/loop` | **Missing in Codex CLI.** The [Scheduled tasks](https://learn.chatgpt.com/docs/automations?surface=app) page states: "Codex CLI doesn't provide the Scheduled management interface." Scheduled tasks exist only in ChatGPT web and the desktop app. |
| `control-ui` | **Missing** (no built-in browser tool documented for Codex CLI). Use Playwright or a scripted harness when available. |
| `control-cli` | Shell command execution inside the session sandbox. |
| `create-skill` | Built-in `$skill-creator` skill ([Build skills](https://learn.chatgpt.com/docs/build-skills)). |
| `Grep`, `Glob` | Shell search (`rg`, `git grep`, etc.) inside the session sandbox. |

## Subagent fields

Per [Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents), built-in agent roles are `default`, `worker`, and `explorer`. Custom agents live in `~/.codex/agents/` or `.codex/agents/`.

| Cursor | Codex |
| --- | --- |
| `subagent_type: generalPurpose` | Built-in `default` or `worker` agent. |
| `kayden-agent` | No registered `kayden-agent` file in `.codex/agents/`. Spawn a general subagent whose prompt starts with `"Read .agents/skills/kayden-mode/worker.md, .agents/docs/harness/spark.md, and .agents/skills/kayden-mode/SKILL.md before anything else."` |
| `comment-sicko` | Spawn a subagent with `.agents/skills/no-comments/references/comment-sicko.md` verbatim, then the scope. |
| `readonly: true` | **No separate read-only sandbox for subagents.** The official docs state: "Custom agent instructions can ask an agent to avoid edits, but they don't create a separate read-only sandbox." Subagents inherit the parent's sandbox and approval policy. Write "do not edit files" in the brief and check `git status` afterward. |
| `readonly: false` | Default; inherits the parent session's sandbox and approval policy. |
| `environment: "cloud"` | For isolated local work, use a git worktree with `node scripts/lane.mjs <n>` (see [`spark.md`](spark.md)). Cloud-hosted subagents are separate from Codex CLI. |
| `environment: "local"` | Default. |
| `cloud_base_branch: <b>` | Tell the worker to check out `<b>` first in its worktree. |
| `run_in_background: true` | Use `/subagents` in the CLI to inspect or switch between active agent threads. Exact background flag in tool schema: **unverified**. |
| `resume` | Follow `kayden-mode`'s fresh-subagent default; pass prior context explicitly when spawning a follow-up. |
| `file_attachments` | List file paths in the prompt, or use `/mention` interactively. |

## Models

Per [Models](https://learn.chatgpt.com/docs/models) and [Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents):

| Cursor | Codex |
| --- | --- |
| Model selection | `codex --model <slug>` (`-m`), `codex exec -m <slug>`, or `/model` in an interactive CLI session. Examples in official docs include `gpt-6.2-sol`, `gpt-6.3-astra`, and `gpt-6.1-terra` (availability depends on account/plan/rollout). |
| Reasoning effort | `model_reasoning_effort` in `config.toml` or custom agent files; otherwise inherits the parent session's setting. |
| Subagent defaults | `agents.default_subagent_model` and `agents.default_subagent_reasoning_effort` in `config.toml`. |
| `auto` or `inherit-parent` | Omit explicit model/effort so the subagent inherits the parent agent's model and reasoning effort. |
| The `pstack-models.mdc` rule | `~/.agents/pstack-models.md` if present. Codex does not load it automatically; read it when a skill asks for a role's model. **Unverified** on Spark until Codex CLI is installed. |
| Multi-vendor review panels (`arena`, `interrogate`) | Codex runs OpenAI models only unless a separate tool is invoked. State that limitation and run a second tool for high-risk cross-vendor review. |

## setup-pstack

`setup-pstack` is explicit-only in Codex (its `agents/openai.yaml` sets `allow_implicit_invocation: false`). In Codex:

- Cursor model slugs (`claude-*`, `gemini-*`) are not Codex models. Do not pass Cursor slugs to Codex.
- Write `~/.agents/pstack-models.md` only with models confirmed available in the user's Codex account, or `inherit-parent`.
- Exact interactive model detection command in Codex CLI: **unverified**.

## Paths

| Cursor | Codex |
| --- | --- |
| `.cursor/skills/` | `.agents/skills/` from `$CWD` up to the repository root (`$REPO_ROOT/.agents/skills`). Codex also reads `$HOME/.agents/skills` and `/etc/codex/skills`. |
| `disable-model-invocation: true` | `agents/openai.yaml` with `policy: { allow_implicit_invocation: false }` ([Build skills](https://learn.chatgpt.com/docs/build-skills)). Explicit `$<name>` invocation still works. |
| Skill descriptions at startup | Starting in Codex CLI 0.176.0, the initial skill list omits descriptions by default (names and locations only) unless `omit_skill_descriptions = false` is set under `[features]` in `~/.codex/config.toml`. |
| Initial skill list context budget | Up to 2% of the model context window by default (or 8,000 characters if window size is unknown). With 63 skills in Spark, check in a live Codex session whether all skills appear in `/skills` (**unverified**). |
| `.cursor/rules/*.mdc` | `AGENTS.md` (and `AGENTS.override.md`) discovered from `~/.codex/` and repo root down to `$CWD`, combined up to `project_doc_max_bytes` (32 KiB by default). Codex ignores `.mdc` files. |
| Custom subagents (`agents/*.md`) | `.codex/agents/` (project) or `~/.codex/agents/` (personal). Exact format beyond the summary on the Subagents page: **unverified**. |
| Transcripts | Exact local transcript path format: **unverified** in the pages fetched here. |

## Cursor-only features

Codex has no Cursor Automations, Bugbot, Cursor cloud agents, or built-in PR tool. When a step needs one, write `Skipped in Codex: <step>. <reason>.` and continue.

| Cursor | Codex |
| --- | --- |
| Cursor Automations (`update_state` routines, `api2.cursor.sh/automations` webhooks, `SendToUser` secret requests) | Skip with the line. `make-bot-ui` and `automations/benny` do not run in Spark. |
| Bugbot | Review comments on a GitHub PR are ordinary review threads; handle them with `gh`. Skip steps that start or configure Bugbot. |
| Cursor cloud agents | Use a local git worktree with `node scripts/lane.mjs <n>`. |
| Built-in PR tool | Use `gh` commands per [`spark.md`](spark.md) and [`Documents/automation/pull-requests.md`](../../../Documents/automation/pull-requests.md). |
