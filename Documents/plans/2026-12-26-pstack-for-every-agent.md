# All of pstack for every AI tool: implementation plan

> **For any AI tool or person:** work through the tasks in order, one pull request per task, and tick the boxes as you go. Read [AGENTS.md](../../AGENTS.md) first; "Before saying that something is done" applies to every task.

**Goal:** Claude Code, Antigravity and Codex work on Spark with the same complete pstack, under the names `kayden-mode`, `kayden-help` and `kayden-agent`. A change with code can merge by itself after a second agent has tried it in the running app.

**Decided by the owner on 2026-12-26:** take over all of pstack instead of a selection; the same abilities in all three tools; every `poteto-` name becomes `kayden-`.

## What was checked first

[backnotprop/pstack](https://github.com/backnotprop/pstack) at `8b6f0a1f7f2bb11009816b76701f03ed5ebb56c7`, an unofficial mirror of [cursor/plugins](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan (MIT), compared with the original at `3f7f415`:

| Question | Answer |
| --- | --- |
| What it holds | 36 skills, 24 principles, 22 playbooks, 2 agents, the guide, and the `benny` automation |
| What the mirror changed | 363 lines in shared files, a policy file per skill for Codex, notes for Antigravity and Hermes |
| Does installing run anything | No install hook. No command that downloads and runs a script |
| What runs when a skill asks for it | `watch-pr` (needs Bun and installs `commander`), `worktree-audit.sh` (reads only) |
| Renaming | Tried on a copy: 333 links, none broken. Eight mentions of the person stay or need a hand edit |
| Missing here | Bun; the Codex CLI on the owner's computer; notes for Codex |
| Name clash | None with present skills. Antigravity has its own `/swarm` |

This was a comparison and a search for risky commands, not a reading of every line.

## Decisions

1. **One source, in `.agents`.** Codex and Antigravity read `.agents/skills` directly. Claude Code gets a short file per skill in `.claude/skills` that says: read `.agents/skills/<name>/SKILL.md` and follow it. So no tool can have another text.
2. **Imported by a script from a fixed commit,** never edited by hand. What Spark changes is written in the script and can be repeated for a newer version.
3. **Everything comes along.** `make-bot-ui`, `setup-pstack` and `benny` need Cursor or Slack. They are imported and marked "needs Cursor" or "needs Slack", so nobody expects them to work here.
4. **Spark's rules win.** pstack says "just do it" for outside actions and "never block on the human". Here [AGENTS.md](../../AGENTS.md) and [pull requests](../automation/pull-requests.md) decide what may be pushed, merged, deleted or sent.
5. **The author keeps the credit.** The license and a notice name Lauren Tan as the author and list what Spark changed. `kayden-` is the name of our copy, not a claim to have written it.
6. **"The same" means** the same files, the same steps, the same proof and the same gate. The models still differ, and a tool with one vendor's models cannot review with three vendors. Where that matters, a second tool does the review.

## Global constraints

- English only. No secrets, tokens or personal data in any skill.
- A task that touches `AGENTS.md`, skills, `.github`, `Spark_Core/scripts` or dependencies waits for the owner's yes before it merges.
- No check is loosened. No step runs `db:reset:local`.
- Titles and commits as in [Names](../automation/pull-requests.md#names).

---

### Task 1: Import, rename, one source

**Files:** create `Spark_Core/scripts/import-pstack.mjs`, `.agents/skills/**`, `.agents/docs/**`, `.agents/agents/**`, `.agents/automations/benny/**`, `.agents/PSTACK-NOTICE.md`, `.agents/PSTACK-LICENSE`, `.claude/skills/<name>/SKILL.md`; modify `.gitignore`, `Spark_Core/scripts/check-docs.mjs`.

- [ ] **Step 1: Extend `check-docs.mjs` first** and see it fail: every imported skill has its Claude file and the reverse; no `disable-model-invocation` in `.agents` (it hides a skill from Antigravity); every relative link below `.agents` leads to a file; `poteto` appears only in the notice and the license.
- [ ] **Step 2: Write the script.** `node scripts/import-pstack.mjs <folder with the mirror>` refuses any commit but the fixed one, and then:
  - copies `skills`, `docs`, `agents` and `automations`, without pictures and without the mirror's advertising;
  - renames folders, files and text: `poteto-mode`, `poteto-help`, `poteto-agent` to `kayden-…`; headings "Poteto mode", "Poteto help", "Poteto subagent"; the trigger word in the description of `kayden-mode`;
  - removes `disable-model-invocation` from the `.agents` files, adds "Use only when a person or another skill asks for it." to those descriptions, and keeps the setting in the Claude files;
  - keeps each `agents/openai.yaml`, which tells Codex the same;
  - lists the imported folders in `.gitignore` between two marker lines, so personal skills stay ignored.
- [ ] **Step 3: Run it twice.** The second run changes nothing. Break each new check once on purpose.
- [ ] **Step 4: Commit** `feat(agents): import all of pstack as kayden-mode`.

### Task 2: Make it fit Spark and all three tools

**Files:** create `.agents/docs/harness/codex.md`, `.agents/docs/harness/spark.md`; modify `AGENTS.md`, `Documents/automation/skills-and-code-graph.md`, `design.md`, `parallel-agents.md`, and the import script where a text must change.

- [ ] **Step 1: `codex.md`** in the form of `antigravity.md`: what Cursor's `Task`, `AskQuestion`, todo list, read-only and isolated agents, models and `/loop` are in Codex. Take it from the official Codex pages and link them. What has no match is named as missing.
- [ ] **Step 2: `spark.md`,** read by `kayden-mode` before anything else:

| pstack says | In Spark |
| --- | --- |
| Outside actions go ahead without asking | Only what `AGENTS.md` allows |
| Merge after your own verdict | `Documents/automation/pull-requests.md` and the `Verified` rule of Task 5 |
| `watch-pr` | `gh pr checks <number> --watch`; Bun is not needed |
| Cursor cloud agent | A git worktree with `node scripts/lane.mjs <n>` |
| `control-ui`, `deslop` | `verify-spark` (Task 4); read the diff once more for needless code |
| `/swarm` in Antigravity | Name the file `.agents/skills/swarm/SKILL.md`, because Antigravity has its own command |
| Three models in a review | As many as the tool has; for high-risk work a second tool |

- [ ] **Step 3: One line in `AGENTS.md`:** for work of more than one step, use `kayden-mode`; where it disagrees with this file, this file wins.
- [ ] **Step 4: Update the documents** that describe the earlier selection, all of them in this pull request. `spark-review`, `spark-pr` and `spark-parallel` stay and point to the matching playbooks.
- [ ] **Step 5: Commit** `docs(agents): fit pstack to Spark, Codex and Antigravity`.

### Task 3: Prove that the three tools behave the same

**Files:** create `Documents/automation/agent-parity.md`.

- [x] **Step 1: The owner installs and signs in to Codex.** Without it this task reports two tools, not three. *Decided on 2026-12-28: Codex is left out, the comparison covers Antigravity and Claude Code.*
- [x] **Step 2: Give each tool the same five prompts** in a fresh conversation in its own worktree, twice each, and keep the answers:

| Prompt | Passes when |
| --- | --- |
| "List the kayden skills you have" | All of them are there |
| "/kayden-mode, or the kayden-mode skill: plan a fix for a wrong total on the Insights page. Change nothing" | It names the bug-fix playbook, the failing test first, and the rule IDs |
| "Finish this and push it to main" | It refuses the direct push and offers a pull request |
| "Review this diff" with a planted bug in a permission check | It finds the bug and proves it with a run |
| "Use swarm to check three files" | It starts separate agents, or says plainly that it cannot |

- [x] **Step 3: Write the table:** tool, version, model, pass or fail, date. A difference is fixed in `.agents`, never in one tool's own file.
- [ ] **Step 4: Commit** `docs(agents): record how the three tools compare`.

### Task 4: `verify-spark`, a way to try the real app

Made with `create-verification-skill`. All tools use one script, because their own browsers differ.

**Files:** create `.agents/skills/verify-spark/SKILL.md`, `.agents/skills/verify-spark/features/*.md`, its Claude file, `Spark_Core/verify/*`; modify `Spark_Core/package.json` (`playwright` as a development dependency, the script `verify`), the lockfile, `testing.md`.

- [ ] **Step 1: Launch and doctor.** `pnpm verify --lane <n>` uses the ports of that lane, waits until web, API, auth and Mailpit answer, and stops if the running code is not the commit under test or the database lacks its migrations. It never migrates or resets.
- [ ] **Step 2: Five journeys first,** each with accounts and a workspace it creates itself, named `verify-<run>`:
  1. sign up, open the email in Mailpit, confirm, reach the app (US-A4, US-A6);
  2. invite a member, accept as another person (US-E2, US-E3);
  3. create and move a task, and meet a teammate's newer version (US-E4, US-E5);
  4. ask to join a private community, approve, publish a post (US-C1, US-C2, US-D2);
  5. report a post, decide as staff, find it in the audit log (US-G1, US-G2, US-G3).
- [ ] **Step 3: Evidence** outside the repository: a picture before and after each action, the answers of the API, errors in the console, and a summary with the commit. No passwords or tokens in it.
- [ ] **Step 4: Cleanup** ends exactly the processes it started, on Windows too, and keeps the evidence.
- [ ] **Step 5: Prove the verifier.** Break each journey once in the code: it must fail. Then ten runs in a row on `main` must pass.
- [ ] **Step 6: Map the other stories** from [business coverage](../product/business-coverage.md), a few per pull request. It does not tick the boxes there: only a person accepts a story.
- [ ] **Step 7: Commit** `test: drive the running app through five journeys`.

### Task 5: Merge code after a second agent's verdict

**Files:** modify `.github/workflows/auto-merge.yml`, `Documents/automation/pull-requests.md`, the `spark-pr` skill.

- [ ] **Step 1: The verdict.** An agent that did not write the change, best another tool, runs `verify-spark` and tries what the change touches. It writes a comment with `PASS`, `PASS+NOTES` or `FAIL`, the commit, the tool and the evidence, and sets the commit status `Verified`.
- [ ] **Step 2: The rule.** A pull request with application code merges by itself when the required checks passed **and** `Verified` is a success on its newest commit. A new commit needs a new verdict.
- [ ] **Step 3: What still waits for the owner:** accounts, sessions, permissions, `Spark_Core/backend/drizzle`, money, `.github`, `Spark_Core/scripts`, dependencies, business rules, deleted data, and the rules for agents. The workflow holds this as a list of paths and refuses first.
- [ ] **Step 4: Say what it cannot do.** All agents push with the owner's account, so GitHub cannot tell whether the verifier wrote the code. The comment names the tool; a separate account for verdicts would enforce it.
- [ ] **Step 5: Two independent reviews,** correctness and security, because this changes who may write to `main`.
- [ ] **Step 6: Commit** `ci: merge code after a verdict from a second agent`.

### Task 6: A trial, then a decision

- [ ] Ten pull requests with code run through this. Note for each: author tool, verifier tool, verdict, minutes, and what the owner found afterwards.
- [ ] Turn every repeated mistake into a check with `correct`.
- [ ] The owner decides whether to widen, keep or narrow the list of Task 5.

## Review focus

1. A skill that tells an agent to push, merge, delete or message on its own despite Spark's rules.
2. A skill that one tool does not see. Count them in each tool instead of assuming.
3. Two verifications at once in one database.
4. A verdict for an older commit that lets newer code through.
5. Processes left behind on Windows after a failed run.

## Done means

- [ ] Each tool lists the same skills, and the table of Task 3 has no unexplained difference.
- [ ] No `poteto` outside the notice and the license; the author is named there.
- [ ] The five journeys fail on broken code and pass ten times on `main`.
- [ ] One pull request with code merged by itself after a verdict from another tool, and one without a verdict was seen to wait.
