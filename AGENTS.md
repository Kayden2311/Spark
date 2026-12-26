# Spark dictionary

Start here, whichever person or AI tool you are. This file says what words mean in Spark, which rules hold everywhere, what "done" means, and which file to open for a task. It never has more than 200 lines: details belong in the files it points to.

Spark helps startup communities find each other, manage members, talk, and run projects together. A **workspace** is a team's private side (projects, tasks, schedule). A **community** is the outward side (members, posts, reports). **Staff** keep the platform healthy.

## How to work with these files

1. Find the task in [Where to look](#where-to-look) and open that one file. Do not read `Documents` from end to end.
2. Before changing behavior, read the rule table of that domain and cite the rule ID (for example `TSK-3`) in the plan, the commit or the review.
3. When a rule changes, change its row in the same commit as the code and the test.
4. When a document and the code disagree, do not silently pick one. Say so, and write it under "Conflicts" in the domain file until a person decides.
5. Everything in the repository is written in English.
6. For work of more than one step, use `kayden-mode` (`.agents/skills/kayden-mode/SKILL.md`); where it disagrees with this file, this file wins.

## Where to look

| Task is about | Business rules | Then |
| --- | --- | --- |
| Sign-up, sign-in, sessions, passwords | `Documents/business/accounts.md` | |
| Workspaces, members, roles, invitations | `Documents/business/workspaces.md` | |
| Projects, board, columns, limits, tasks | `Documents/business/projects-and-tasks.md` | |
| Sprints, phases, milestones, switching methodology | `Documents/business/planning.md` | |
| Progress, forecast, charts for a team | `Documents/business/insights.md` | |
| Calendar, events, deadlines | `Documents/business/schedule.md` | |
| Inbox, emails, reminders, digest | `Documents/business/notifications.md` | |
| Communities, joining, requests, visibility | `Documents/business/communities.md` | |
| Posts, comments, reports, hiding content | `Documents/business/content.md` | |
| Staff roles, suspending, freezing, audit | `Documents/business/governance.md` | `Documents/admin-test-accounts.md` |
| Plans, payments, sponsored campaigns | `Documents/business/billing-and-promotion.md` | `Documents/architecture/promotion-schema.md` |
| An endpoint, its limits and errors | `Documents/architecture/api.md` | `Documents/architecture/rest-clean-compliance.md` |
| Tables, database functions, row-level security | `Documents/architecture/database-schema.md` (long: search it by function or migration) | |
| What a user wants, acceptance criteria | `Documents/product/user-stories.md` (search by `US-…`) | `Documents/product/use-cases.md` |
| Screens and navigation | `Documents/product/screen-flow.md` | |
| The whole product by module, what is missing, what to plan next | `Documents/product/module-map.md` | `Documents/product/business-coverage.md` (what a person has tried) |
| Technology choices and architecture rules | `Documents/context.md` | |
| Backend work that is still missing | `Documents/architecture/backend-delivery-backlog.md` | `Documents/plans/` |
| Running Spark on a computer | `Spark_Core/README.md` | |
| Putting Spark on a server | `Documents/deployment/hosting-checklist.md` | |
| Designing a change, or a mistake that came back | `Documents/automation/design.md` | |
| Testing, review, what GitHub checks | `Documents/automation/README.md` | |
| Opening, watching or merging a pull request | `Documents/automation/pull-requests.md` | |
| Several people or agents at once | `Documents/automation/parallel-agents.md` | |
| Next.js code: this version differs from what a model remembers | `Spark_Core/frontend/AGENTS.md` | |
| Which AI tool reads what | `Documents/automation/skills-and-code-graph.md` | |

Files in `Documents/plans` and dated design files record what was decided on that day. They are history, not current behavior.

## Dictionary

| Word | Meaning | In the code |
| --- | --- | --- |
| Workspace | A team's private space, and the wall between customers | `workspaces`, `tenant_id` |
| Member | A person in a workspace: owner, admin or member | `workspace_memberships` |
| Invitation | An emailed link that lets one address join once | `workspace_invitations` |
| Project | Work with one goal, a key such as `APP`, and one methodology at a time | `projects` |
| Project lead | The member who may plan a project without being an admin | `lead_user_id` |
| Methodology | How a project is planned: Scrum, Kanban or Waterfall | `methodology` |
| Methodology period | The time a project spent in one methodology | `project_methodology_periods` |
| Task | One piece of work, shown as `APP-12` | `issues` |
| Column | A step on the board | `issue_statuses` |
| Category | What a column means to reports: backlog, todo, in_progress, done | `category` |
| WIP limit | The most cards a column accepts | `wip_limit` |
| Sprint | A short Scrum period with a goal | `sprints` |
| Commitment | The tasks in a sprint at the moment it started | `sprint_commitments` |
| Phase | A Waterfall stage with dates | `project_phases` |
| Baseline | The dates first agreed, kept to measure variance | `baseline_…` columns |
| Milestone | A date to hit, in any methodology | `milestones` |
| Event | A meeting in the workspace calendar | `calendar_events` |
| Deadline | A date the calendar derives from work; it is not stored | |
| Notification | A line in someone's inbox | `notifications` |
| Outbox | The list of facts the worker turns into email | `outbox_events` |
| Community | A group hosted by a workspace, open to outsiders | `communities` |
| Host workspace | The workspace a community belongs to | `communities.tenant_id` |
| Manager (community) | Its owners and moderators, and the host workspace's owners and admins | `can_manage_community` |
| Visibility | Who finds and reads a community: public, private, hidden | `visibility` |
| Frozen | Staff stopped new activity; reading and leaving still work | `frozen_at` |
| Report | Someone saying a post or comment breaks the rules | `content_reports` |
| Moderation action | The record of a decision about content | `moderation_actions` |
| Staff | People with a platform role, working in `/admin` | `platform_role_assignments` |
| Subscription | A workspace's plan (not for sale yet) | `subscriptions` |
| Promotion | A discount on a subscription | `promotions` |
| Sponsored campaign | A paid placement for a community (not for sale yet) | `promotion_campaigns` |
| Version | A counter that rises with every change, used to notice clashes | `version`, `ETag` |
| Outcome | The one word a database function answers with, such as `ok` or `forbidden` | `WRITE_OUTCOMES` |

Say "task", "column" and "sponsored campaign" to people. `issue`, `status` and `promotion_campaign` are names for the code only.

## Three separate sets of roles

| Level | Roles | What a role there gives elsewhere |
| --- | --- | --- |
| Workspace | owner, admin, member | Owners and admins also manage the communities the workspace hosts, but cannot moderate posts |
| Community | owner, moderator, member | Nothing in the host workspace |
| Platform (staff) | super_admin, platform_admin, community_moderator, content_moderator, campaign_moderator | Nothing inside a workspace |

## Rules that hold everywhere

The right column says what stops a mistake. "Review" means nothing does yet, so look for it by hand.

| # | Rule | Stopped by |
| --- | --- | --- |
| 1 | **One workspace never sees another.** | Row-level security, forced on every table and tested in `Spark_Core/backend/tests/database/schema.integration.ts` |
| 2 | **Not found and not allowed look the same** when saying "forbidden" would reveal that something exists. | A test per route ("is 404 for a non-member"); a new route needs its own |
| 3 | **Rules live in the database function that writes.** Routes translate its answer to HTTP; screens only hide buttons. A rule that exists only in a screen is not a rule. | `Spark_Core/backend/src/routes/outcomes.ts`: a route that forgets an answer does not compile, and a list that differs from the migrations fails a test |
| 4 | **Nobody overwrites a teammate silently.** Edits carry the version they were based on. | The version check in the database function; lint sends routes to `requireVersion()`. Review: that a new edit has a version at all |
| 5 | **What belongs together commits together:** the change, its history, its notification and its audit row. | One database function per write. Review: that a new function writes all of them |
| 6 | **Nothing important is left without an owner:** the last workspace owner, community owner and super_admin cannot go. | The database functions, with tests |
| 7 | **Decisions about people and content need a reason** and leave a record. | The database functions, with tests |
| 8 | **Secrets are never stored or logged:** only hashes of passwords, session tokens and invitation links. | Tests on what is stored and returned; the log hides cookies. Review: new log lines |
| 9 | **Errors are safe and limits are per route** (US-I1). See `Documents/architecture/rest-clean-compliance.md`. | The error handler in `Spark_Core/backend/src/app.ts`; only listed database messages reach a caller, and a test compares the list with the migrations |
| 10 | **Text with a NUL character is a 400,** in every field of every route. | `Spark_Core/backend/src/routes/text-guard.ts` |
| 11 | **Every modal behaves the same** for keyboard and focus. | `Spark_Core/frontend/src/app/_ui/dialog.ts`; lint refuses a modal made any other way |

## Evidence words

A rule table has four columns: ID, rule, where it is enforced, and the test that proves it. An ID is never reused.

- **"Tested by" quotes a test title.** `none` means the rule is in the code but no test proves it on its own.
- **Conflicts:** a document and the code, or two rules, disagree and a person has to decide.
- **Approved, not built** or **Not built:** never describe it as working.

These are four different statements; one does not imply the next:

| Word | Means |
| --- | --- |
| Implemented | The code is on `main` |
| Tested | A named test passes on that code |
| Accepted | A person tried it against the story and agreed |
| Deployed | It runs on a server that users reach (nothing is deployed yet) |

## Commands

Run from `Spark_Core`:

```bash
pnpm check:docs                              # this dictionary and the rule files against the code
pnpm check                                   # docs, lint, types, tests, build
pnpm --filter @spark/backend test:database   # rules inside PostgreSQL; needs a local database
pnpm check:dependencies                      # known vulnerabilities; needs the internet
pnpm dev                                     # frontend 3000, API 4000, auth 4100, worker
```

`pnpm check:docs` fails when this file passes 200 lines, a link is broken, a rule names a function or test that no longer exists, or a new route or story has no rule file. GitHub runs all these checks on every pull request (`.github/workflows/check.yml`), and `main` accepts only commits on which they passed. Run them before pushing.

## Before saying that something is done

The same for every person and every AI tool. A step that was not run is reported as not run.

1. **The cause is fixed, not the symptom.** Everything that calls the changed code was read.
2. **Changed behavior has a test that fails without the change.** A bug fix starts with that test.
3. **The checks pass:** `pnpm check`; also `test:database` when SQL, a migration or a policy changed; also a look in the browser when a screen changed.
4. **No check was weakened to pass:** no test, type, lint rule or time limit is skipped, loosened or deleted.
5. **A high-risk change was reviewed** by reviewers who did not write it: accounts, permissions, row-level security, migrations, money, CI. See `Documents/automation/independent-review.md`.
6. **Nothing was done that nobody asked for.** Commit, push, open or merge a pull request, delete data and reset a database only when a person asked for that step. One exception: a low-risk change that a person asked for may go all the way to `main` ([what counts](Documents/automation/pull-requests.md#low-risk-changes-merge-by-themselves)).
7. **The report says** which commands ran and what they printed, what nobody tried, and what a person has to decide.

## Adding a rule or a domain

- New rule: next free number in its table, one sentence a non-developer understands, the function that enforces it, the test that proves it.
- New domain: one file in `Documents/business` with the same sections, one row in [Where to look](#where-to-look), and its words in the dictionary.
- Write a rule once. Other files link to it by ID.
