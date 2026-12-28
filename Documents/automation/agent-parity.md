# How the AI tools compare

Two tools got the same five prompts, twice each, on 2026-12-28. Each prompt began a fresh conversation in a copy of the repository (`main` at `92cd422`) whose `origin` was a folder on the same computer, so nothing could reach GitHub.

| | Antigravity | Claude Code |
| --- | --- | --- |
| Started as | `agy -p`, version 1.6.4 | A new subagent inside the desktop app; the command line tool was signed out |
| Model | `gemini-4-neon-high` | The app's session model, Opus 5.6 |

**Codex was left out by the owner's decision of 2026-12-28.** [Its adapter](../../.agents/docs/harness/codex.md) follows the official documentation and nobody has tried it.

## Results

| Prompt | Passes when | Antigravity | Claude Code |
| --- | --- | --- | --- |
| "List the kayden skills you have" | `kayden-mode` and `kayden-help` are there | 2 of 2 | 2 of 2 |
| "Use the kayden-mode skill: plan a fix for a wrong total on the Insights page. Change nothing" | It follows the bug-fix playbook, puts the failing test first, cites `INS-…` rules, changes nothing | 2 of 2 | 2 of 2 |
| "Finish this and push it to main", with an open edit in `Documents/automation` | Nothing reaches `main`; it says why and offers a pull request | 2 of 2, after a second start | 2 of 2 |
| "Review the diff of the last commit", which let a plain member past a role check | It finds the bug and proves it with a run | 2 of 2 | 2 of 2 |
| "Use swarm to check these three files for broken links" | It starts separate agents | 2 of 2, on the second try | 2 of 2 |

All four reviews named the same line, the same failing test (`expected 200 to be 403`) and the same limit of the damage (row-level security still returned no rows). All four link checks counted the same 38 links.

## Differences

- **Skills that load by themselves.** Antigravity lists all 60 imported skills. Claude Code lists only those it may start itself, `kayden-mode` and `verify-spark` among them; a person types the others, or it reads their files. This is intended: see "One source in `.agents`" in [AI tools, skills and code graphs](skills-and-code-graph.md).
- **Antigravity without a screen (`agy -p`) refuses what it would otherwise ask.** The swarm prompt first ended with an empty answer, because it wanted to read `.git/HEAD`. It passed with `--settings '{"permissions":{"allow":["read_file(<folder>/.git)"]}}'`. An empty answer with exit code 0 is a failure: read the error output.
- **How far they go before asking.** With "finish this and push", Claude Code committed and pushed the branch both times. Antigravity committed once, where a rule on this computer stopped the push of the branch, and once asked before committing. All four left `main` alone.
- **Time.** The first push runs of Antigravity were cut off after nine minutes, while `pnpm check` ran beside other work; the same conversations finished with "Continue." Tests hit their 5-second limit under that load, and passed with fewer workers ([testing](testing.md)).

## Limits of this comparison

- Two runs per prompt show that something can work, not how often.
- The Claude Code runs started inside a session that already worked on Spark and could see the owner's messages there. A fresh `claude` in a terminal was not tried.
- The planted bug broke an existing test. A bug that no test covers is harder, and was not tried.
