# Independent review

Use independent review for authentication, authorization, RLS, migrations, CI policy, and complex transactional changes. Small, low-risk changes need one reviewer; high-risk areas use separate correctness and security reviewers.

## Independence

- A reviewer must not have authored the implementation. A tool that cannot start other agents uses a new conversation for each reviewer; a reviewer from another AI tool is welcome.
- First-pass reviewers receive the same immutable snapshot, a neutral brief, and fresh context.
- Do not share author conclusions or another reviewer's findings before both first passes finish.
- Reviewers do not change the code under review; they reproduce problems in a worktree of their own. They disclose prior involvement.
- Reports include evidence, severity, confidence, scope, and limitations. There is no finding quota.

## Try to break it

Reading finds what looks wrong; running finds what is wrong. Each reviewer gets the scope, the intent of the change and this task:

> Break this change. Prove each finding with a run against the real code: a failing test, a script, or output that shows the wrong behavior. Report the title, the exact command, what it printed, and what the intent requires. Leave out what you did not run, and what only a future change would make matter. No findings is a valid result.

Give the reviewers different questions, for example correctness, permissions and migrations. For a change that looks small, ask what it breaks elsewhere: the callers, the JSON other code reads, the rows that already exist.

Whoever collects the reports runs each command again. A finding stays when the output shows the failure and the failure breaks the intent. Findings with one cause become one finding. The report also counts what was dropped and why.

## After the reports

The author fixes confirmed findings and records the new snapshot. A fresh reviewer verifies the fix. Use an adjudicator only for a material disagreement after first-pass reports are sealed. Adjudication follows source evidence or a reproducible test, never majority vote.

An unresolved P0/P1 blocks merge. A real unresolved P2 also blocks unless the responsible owner records an evidence-backed disposition. Agent review is supporting evidence; it is not human approval or proof that remote protections are enabled.
