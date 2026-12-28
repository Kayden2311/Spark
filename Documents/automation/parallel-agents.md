# Several agents at once

One agent is the default. Each extra one starts without the conversation and costs as much as the first, so use several only when a person asked for it or agreed to the plan, and the work has one of these shapes:

| Shape | Use it when | It ends when |
| --- | --- | --- |
| **Split** | The parts touch different files, or answer different questions (matches the `swarm` skill) | Every part has a result. A missing result is a gap, never a pass |
| **Race** | One thing could be built in several shapes and the choice is expensive to undo (matches the `arena` skill) | One result is the base, chosen by criteria written down before the start. One or two ideas from the others are added by hand |
| **Review** | A change is risky (matches `spark-review` and the `interrogate` skill) | The findings that a run proved are fixed; see [independent review](independent-review.md) |

One feature with one migration is one agent's work. Splitting it costs more than it saves.

## Separate what they share

Two agents that write to the same place overwrite each other. Settle these before anyone starts:

| Shared | How it stays apart | If it goes wrong |
| --- | --- | --- |
| Files, branch | One git worktree and one branch each | |
| Ports, `.env`, `node_modules` | One lane each: `node scripts/lane.mjs <1-8>` | The script refuses a number that is taken (lane 9 is omitted because auth port `4190` is refused by Node `fetch`) |
| Database tests | Nothing to do: every run has its own schema and locks | |
| Development database, Redis, Mailpit | All lanes use the same ones. Only the lead runs `db:migrate`, `db:reset:local` or a seed, from the main checkout | Nothing stops a lane that lacks the newest migration: it runs on the newer database and fails where a function changed. Merge `main` into it first |
| Emails | Not apart: the worker of any running lane sends them, with links to its own port. To test an email, stop the other lanes | A link opens another lane; the data is the same |
| Migration numbers | One agent writes migrations. When two branches have one, the second to land takes the next number and a later `when` in `meta/_journal.json` | `readMigrations` refuses an equal or earlier `when`; without it, existing databases skip the migration |
| Rule IDs | The next free number at the moment of landing | `pnpm check:docs` fails on a number used twice |
| `AGENTS.md`, `outcomes.ts`, `schema.ts`, `pnpm-lock.yaml` | One agent, or the lead | A merge conflict |

A lane, from the main checkout:

```bash
git worktree add ../Spark-lane-1 -b <branch> origin/main
cd ../Spark-lane-1/Spark_Core
node scripts/lane.mjs 1
pnpm dev   # web 3010, API 4010, auth 4110
```

Running the script again changes the ports only. `git worktree remove ../Spark-lane-1` removes the lane.

## The brief

An agent knows only what the brief says. Each brief names:

1. The goal, and what "done" looks like as something that can be run.
2. The commit to start from, the lane number, and the files it may change.
3. The rule IDs and the one document to read.
4. The checks to run, and what to report: `PASS`, `ISSUES` or `BLOCKED`, with the commit, the command and its output. It lists every issue it can prove, not only the first.

A brief contains no secrets. A reviewer's brief also leaves out what the author believes about the change.

## The lead

The lead splits the work, and answers for the result as if they had written it:

- Read every diff. "Done" in a report is a claim, not evidence.
- Run the checks again on the combined code. Parts that pass alone can fail together.
- Give a fix or a second attempt to a fresh agent with the first report. After a second failure, say what is missing instead of trying a third time.
- Report results in your own words: what was found, what was dropped and why, what nobody looked at.
