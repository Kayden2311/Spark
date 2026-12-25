# Projects, board columns and tasks

A project belongs to one workspace and works in one methodology at a time. In code a task is an `issue` and a column is an `issue_status`. Stories: US-E4, US-E5, US-E7, US-E10. Sprints, phases and the methodology switch: [planning.md](planning.md).

**Code:** `src/routes/workspace/projects.ts`, `src/routes/workspace/issues.ts`, `src/routes/workspace/methodologies.ts`, `src/modules/work/domain/methodology.ts`. **Screens:** `/w/[slug]/projects/new`, `/w/[slug]/p/[key]` (board and task drawer) and its `overview` and `settings` tabs.

## Who may do what

| Action | Owner, Admin | Project lead | Member |
| --- | :---: | :---: | :---: |
| Create a project | yes | no | no |
| Edit project settings, columns and limits | yes | yes | no |
| Create, edit, assign, move and archive tasks | yes | yes | yes |

## Starting columns

| Methodology | Columns (limit) |
| --- | --- |
| Scrum | Backlog, To do, In progress, In review, Done |
| Kanban | Backlog, Ready (8), In progress (4), Review (3), Done |
| Waterfall | Not started, In progress, In review, Done |

## Rules: projects and columns

| ID | Rule | Enforced by | Tested by |
| --- | --- | --- | --- |
| PRJ-1 | A project key has 2 to 10 characters, starts with a letter, uses capitals and digits, and is unique in its workspace. | `ws_create_project`, `key_taken` | "guards project creation" |
| PRJ-2 | A workspace has at most 50 projects that are not archived. | `too_many_projects` | "guards project creation" |
| PRJ-3 | Creating a project also creates its board, columns, first methodology period and, for Waterfall, its phases with a sign-off milestone each. | `ws_create_project` | "creates projects with their methodology structure" |
| PRJ-4 | Only Scrum has a sprint length: 7 to 28 days, 14 by default. | `projects_sprint_length_scrum_only`, `projects_sprint_length_range` | "enforces methodology-specific project fields" |
| PRJ-5 | Waterfall needs a start date, a target date and 1 to 12 phases. | `ws_create_project` | "guards project creation" |
| PRJ-6 | The project lead is an active member of the workspace. | `invalid_lead` | "guards project creation" |
| PRJ-7 | A board has 2 to 12 columns with different names, at least one of them "done" and at least one not. | `ws_create_project` | "guards project creation" |
| PRJ-8 | Each column belongs to a category: backlog, todo, in_progress or done. Reports use the category, never the name. A column that has tasks keeps its category. | `guard_status` | "rejects incomplete mappings and category changes of referenced columns" |
| PRJ-9 | A WIP limit is empty or 1 to 99, and cannot be set below the cards already in the column. | `wip_below_occupancy` | "edits column names and WIP limits" |

## Rules: tasks

| ID | Rule | Enforced by | Tested by |
| --- | --- | --- | --- |
| TSK-1 | A task gets the next number in its project (`KEY-n`). Numbers are never reused. | `next_issue_number` | "creates issues with numbers, positions and history" |
| TSK-2 | A full column refuses a task that enters it: created there, moved in or restored. Reordering and editing inside it always work. | `wip_limit_reached`, `guard_issue` | "enforces WIP on moves but not on reorders", "archives and restores issues" |
| TSK-3 | Every change sends the version the person saw. If a teammate changed the task first, the change is refused (`412`), never merged silently. | `ws_update_issue` | "rejects a stale version once under concurrency" |
| TSK-4 | Every change adds exactly one version, one history entry and one outbox row, in one transaction. | `check_issue_change_set` | "requires issue versions to commit with matching history and outbox" |
| TSK-5 | An assignee must be an active member. A task still assigned to someone who left stays editable. | `invalid_assignee` | "guards issue updates" |
| TSK-6 | Being assigned by someone else notifies you. Assigning yourself does not. | `issue_assigned` | "notifies the assignee but not a self-assignment" |
| TSK-7 | Retrying "add task" with the same key within 24 hours returns the first task. The same key with other content is refused. | `issue.create`, `idempotency_key_reused` | "replays idempotent creates" |
| TSK-8 | "Started" is set the first time a task enters an in_progress column and never moves. "Completed" is cleared when a task is reopened. | `guard_issue` | "stamps started_at on first in-progress move" |
| TSK-9 | Archiving keeps the task and its history. An archived task can only be restored. | `ws_update_issue` | "archives and restores issues" |
| TSK-10 | Title up to 200 characters, description up to 10,000, story points 0 to 100 with two decimals. A project holds at most 10,000 tasks that are not archived. | `ws_create_issue`, `too_many_issues` | "guards issue creation" |

## Not built

- Epics, subtasks, labels, links between tasks and task comments have tables but no endpoint; the API accepts only task, bug and story.
- No endpoint archives a project.
- A link to a task beyond the first 500 on a board cannot open it: there is no lookup by key.
