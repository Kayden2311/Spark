# Designing a change

Most changes need none of this: make the smallest change that solves the problem. Use it when a change adds a table, a database function or a shared component, moves a decision to another place, or would be expensive to undo.

## Before the code

1. Follow the request through everything it touches: screen, route, database function, tables, worker, tests. Read the rule table of the domain.
2. Write how the caller will use the new thing. For a route that is the screen; for a function it is the route.
3. Sketch two shapes that differ in structure, not in names: types, signatures, and which file owns what.
4. Pick the one where each piece of state has one owner, each task has one way to do it, and callers need to know least. Say in the commit what you gave up.
5. Settle an open question by running something small, not by arguing.

If the same workaround appears twice while building, go back to step 3.

## While reshaping code

Behavior stays, structure moves. Record the behavior first (a test, or the old and new code answering the same requests), move every caller in one go, and delete the old way in the same change.

## When a mistake comes back

A mistake that was fixed twice is a fault in the design, not in the last person who made it. Fix it at the highest level that works:

| Level | How | Example in Spark |
| --- | --- | --- |
| 1. It cannot happen | One owner, one way to do it | `useDialog()` replaced four copies of the same focus code; one guard refuses NUL in every route |
| 2. It does not compile | A type without room for the mistake | `answers()` lists every word a database function can give; a chart accepts only field names of its rows |
| 3. Lint fails | The message names what to use instead | `no-restricted-syntax` in both `eslint.config.mjs` files |
| 4. A test fails | Check the behavior, not how it is built | `database-contract.test.ts` compares the code with the migrations; `dialog-focus.test.tsx` runs one contract over every modal |
| 5. A sentence | Only where judgment is needed | The "Review" entries in `AGENTS.md` |

Show that the new check fails on the old mistake before relying on it. Then update the "Stopped by" column in `AGENTS.md`, and remove the sentence that the check replaced.

## Source

Spark imports all of [pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan (MIT) through the mirror [backnotprop/pstack](https://github.com/backnotprop/pstack) at commit `8b6f0a1f7f2bb11009816b76701f03ed5ebb56c7`, using `Spark_Core/scripts/import-pstack.mjs` under the `kayden-` names (see [`.agents/PSTACK-NOTICE.md`](../../.agents/PSTACK-NOTICE.md)). The `architect`, `correct`, and refactoring skills apply here; `swarm`, `arena`, and `interrogate` apply in [several agents at once](parallel-agents.md) and [independent review](independent-review.md); the pull-request playbooks apply in [pull requests](pull-requests.md). Where pstack conflicts with Spark's rules on pushing, merging, deleting, or asking, [`.agents/docs/harness/spark.md`](../../.agents/docs/harness/spark.md) and [AGENTS.md](../../AGENTS.md) win. `make-bot-ui` needs Cursor and `automations/benny` needs Cursor and Slack, so neither runs in Spark.
