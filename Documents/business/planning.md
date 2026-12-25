# Planning: sprints, phases, milestones and switching methodology

Only workspace owners, admins and the project lead may plan. Every member can read the plan. Stories: US-E8, US-E9, US-E11.

**Code:** `src/routes/workspace/planning.ts`. **Screens:** the `backlog` (Scrum), `timeline` (Waterfall) and `settings` tabs of `/w/[slug]/p/[key]`.

## States

- Sprint: `planned` → `active` → `completed`, or `planned` → `cancelled` when the project leaves Scrum.
- Milestone: open or completed; it can be reopened.
- Methodology period: one open period per project; a switch closes it and opens the next.

## Rules

| ID | Rule | Enforced by | Tested by |
| --- | --- | --- | --- |
| PLN-1 | A project has at most one active sprint. | `already_active`, `sprint_already_active` | "starts one sprint at a time" |
| PLN-2 | A sprint needs both dates to start. Its end is 1 to 28 days after its start. | `check_sprint_dates`, `missing_dates` | "creates and edits sprints", "starts one sprint at a time" |
| PLN-3 | Starting a sprint records its tasks and points as the commitment. Later changes do not alter it. | `sprint_commitments` | "snapshots commitments on start" |
| PLN-4 | Starting a sprint tells each assignee of a committed task, except the person who started it. In-app only. | `sprint_started` | "notifies assignees when a sprint starts" |
| PLN-5 | Completing a sprint freezes what was done and moves open tasks to a planned sprint or the backlog. | `ws_complete_sprint`, `invalid_carry_target` | "completes and carries over open work" |
| PLN-6 | Only a planned sprint can change its dates. A completed or cancelled one cannot change at all. | `not_editable` | "creates and edits sprints" |
| PLN-7 | Any active member may put a task in a planned or active sprint; that is an ordinary task edit. | `ws_update_issue` | "assigns issues to sprints through ws_update_issue" |
| PLN-8 | Phases lie inside the project dates, in order, without overlap. A phase that still has tasks or milestones cannot be removed. | `apply_phase_plan` | "refuses overlapping, out-of-range and referenced-delete phase plans" |
| PLN-9 | Moving a phase never changes its baseline. Only "re-baseline" does; it needs a reason and is audited. | `ws_rebaseline_project` | "rebaselines with a reason and an audit row" |
| PLN-10 | Milestones work in every methodology. | `ws_create_milestone`, `ws_update_milestone` | "creates, moves and completes milestones" |
| PLN-11 | A project cannot leave Scrum while a sprint is active. | `active_sprint` | "refuses to leave Scrum with an active sprint" |
| PLN-12 | Leaving Scrum cancels planned sprints and returns their open tasks to the backlog. Completed sprints stay as history. | `ws_switch_methodology` | "cancels planned sprints when leaving Scrum, so re-entering Scrum starts from the backlog" |
| PLN-13 | In a switch every removed column is mapped to a new one, so no task is lost, and no column may end above its limit. | `ws_switch_methodology`, `wip_below_occupancy` | "maps removed columns and moves every issue" |
| PLN-14 | A switch is one transaction, needs a reason and is audited. | `project.methodology_switched` | "guards the methodology switch" |

## Conflicts

- **Sprint length.** US-E8 says a sprint lasts 1 to 28 days. The database checks end minus start, so a sprint that counts both its first and last day can span 2 to 29 calendar days. Harmless today; settle it before printing a duration anywhere.
