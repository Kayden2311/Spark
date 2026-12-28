# Insights: how progress is measured

Every active member of a workspace sees every number; there is no extra role gate. Nothing here writes. Stories: US-E12 to US-E15.

**Code:** `src/modules/work/domain/metrics.ts` (the rules), `src/routes/workspace/insights.ts`. **Screens:** `/w/[slug]/p/[key]/insights`, `/w/[slug]/insights`.

## Definitions

- **Unit:** story points when at least 80% of the tasks have them, otherwise the number of tasks.
- **Done %:** done work divided by all work that is not archived, in that unit.
- **Plan %:** the share of the plan window that has passed. The window is the active sprint for Scrum, and the project's start and target dates for Kanban and Waterfall. Without both dates there is no plan.
- **Forecast:** remaining work divided by the average done per day over the last 14 days.
- **Reliability:** done part of the commitment. **Scope creep:** work added after the start, as a share of the commitment.
- **Variance:** planned end minus baseline end, in days.

## Rules

| ID | Rule | Enforced by | Tested by |
| --- | --- | --- | --- |
| INS-1 | On track: at most 10 points behind plan. At risk: at most 25. Otherwise behind. | `planStatus` | "applies the status thresholds in percentage points" |
| INS-2 | The status is decided from the rounded numbers people see, so it never contradicts them. | `completion` | "scores in points when at least 80% are estimated and counts otherwise" |
| INS-3 | No finished work in 14 days means no forecast, not a guess. | `forecast` | "returns null with no throughput and today with nothing remaining" |
| INS-4 | A milestone is hit when completed by its due date and missed after it. An open one due within 7 days is at risk. | `milestoneState` | "classifies open milestones on the boundary days" |
| INS-5 | Work already done when a sprint started counts neither as committed nor as completed in reliability. | `insight_sprint_outcomes` | "computes sprint outcomes with already-done commitments" |
| INS-6 | Work belongs to its current assignee. Someone who left keeps their row, so rows add up to the total. | `insight_members` | "computes member stats" |
| INS-7 | Days are UTC calendar days ending today; a range is 7 to 180 days. | `rangeOf`, `require_range` | "computes ranges and day arithmetic in UTC" |
| INS-8 | Numbers are replayed from task history, so they survive a methodology switch. | `insight_issue_states` | "replays issue states" |
| INS-9 | Another workspace's project, sprint or period gives `404` and no number. | `period_not_found`, `sprint_not_found` | "isolates tenants" |
| INS-10 | Project summary, workspace insights, and the weekly digest report how many tasks in scope are unestimated (and project summary reports open count); when scoring in points, project Done, Plan vs done, workspace project cards, and weekly digest project lines note tasks without points, and forecast has no date when remaining points are zero while open tasks remain. | `forecast`, `registerInsightRoutes`, `worker_weekly_digest_email`, `unestimatedNote` | "reports unestimated and open task counts and gives no forecast when open tasks lack points", "reports unestimatedCount per project in the same scope as donePercent without changing donePercent or open", "passes unestimatedCount from worker_weekly_digest_email to the email without altering donePercent" |

## Notes

- The burndown's ideal line starts from the committed work not yet done when the sprint started. The Scrum forecast divides the sprint's remaining work by the whole project's 14-day average.
- Computed on read, without a snapshot table. On the seeded demo at 180 days each query took under 20 ms and each warm endpoint answered in about 52 ms or less (10 samples). The cost of `insight_flow` grows with days times task events; if one project gets very large, replay incrementally instead of adding an index.
