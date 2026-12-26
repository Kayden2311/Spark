# Business coverage checklist

What Spark covers, what a person has tried, and what is missing. One line per story in [user-stories.md](user-stories.md). The product as a whole, by module, is in the [module map](module-map.md).

**A ticked box means Accepted:** a person tried the story in the running app and agreed ([evidence words](../../AGENTS.md#evidence-words)). Tick it in a commit and add your name and the date at the end of the line. An AI tool never ticks a box. Without a tick a story is implemented, and its rules are tested as the linked rule file says, but nobody has confirmed that it does what people need.

## Before trying

1. Start Spark as in [the README](../../Spark_Core/README.md), with the three seeds, and open `http://localhost:3000`. Emails arrive at `http://localhost:8025`.
2. Accounts and passwords are in [admin-test-accounts.md](../admin-test-accounts.md). "Maya", "Priya" and "Linh" are the owner, a project lead and a member of Northstar Labs; "User 1" owns Spark Lab and its communities.
3. Use a second browser profile where a line needs two people. Check each screen at phone width too.

## Accounts ([rules](../business/accounts.md))

- [ ] **US-A1** Sign in with email and password. A wrong password and an unknown email give the same message.
- [ ] **US-A2** Sign in with Google or GitHub. Start with `OAUTH_MOCK=1`, then once with each real provider: a new person confirms the profile first; cancelling at the provider returns to a clear message.
- [ ] **US-A3** See who is signed in, and sign out. Going back afterwards shows nothing private.
- [ ] **US-A4** Register. **Gap: a criterion is not met.** An email that is already registered is still disclosed; see [Gaps](#gaps-in-what-is-built).
- [ ] **US-A5** Forgotten password. The link works once; other devices are signed out.
- [ ] **US-A6** Confirm the email. Before that, the workspace pages lead to `/verify-email`; "Resend email" makes the older link useless.
- [ ] **US-A7** Change the password. A wrong current password changes nothing.
- [ ] **US-A8** See devices and sign one out, then all others.
- [ ] **US-A9** Connect and disconnect a provider. The last way to sign in cannot be removed.

## Workspaces ([rules](../business/workspaces.md))

- [ ] **US-E1** Create a workspace as a new, confirmed account.
- [ ] **US-E2** Invite an admin and a member, resend and revoke. Linh cannot invite.
- [ ] **US-E3** Accept an invitation from the email. A different account is refused and told the masked address.

## Projects and tasks ([rules](../business/projects-and-tasks.md))

- [ ] **US-E7** Create one project of each methodology. Linh sees why she cannot.
- [ ] **US-E4** Add, assign, edit and archive a task. The assignee gets one notification and one email.
- [ ] **US-E5** Move a task by mouse, keyboard and on a phone. Two people move the same task: the second is told, nothing is lost. A full column refuses.
- [ ] **US-E10** Rename a column and set its limit. A limit below the cards in it is refused.

## Planning ([rules](../business/planning.md))

- [ ] **US-E8** In Atlas as Priya: create, start and complete a sprint, and choose where open work goes. Linh sees the plan without controls.
- [ ] **US-E9** In Harbor: move a phase and see the variance, add and complete a milestone, re-baseline with a reason.
- [ ] **US-E11** Switch a project to another methodology and map its columns. No task disappears; an active sprint blocks the switch.

## Insights ([rules](../business/insights.md))

- [ ] **US-E12** Open Insights in Atlas (Scrum), Relay (Kanban) and Harbor (Waterfall). Compare three numbers with the board by hand.
- [ ] **US-E13** The members table adds up to the project's totals.
- [ ] **US-E14** The workspace page shows every project, and its overdue list opens the right task.
- [ ] **US-E15** In Beacon, choose the Kanban and then the Scrum period. The charts change, the history stays.

## Schedule ([rules](../business/schedule.md))

- [ ] **US-E6** Create an event, invite, answer, move and cancel it. Moving it asks for the answers again. Check it from two time zones.

## Notifications ([rules](../business/notifications.md))

- [ ] **US-F1** Each kind of notification arrives and opens the right place.
- [ ] **US-F2** Mark one and then all as read. The badge follows.
- [ ] **US-F3** Turn one email off: the notification still arrives, the email does not.
- [ ] **US-F4** The daily reminder at 08:00 in the person's own time zone lists what is due, once.
- [ ] **US-F5** The weekly digest on Monday matches the Insights page.

## Communities ([rules](../business/communities.md))

- [ ] **US-B1** Search signed out. Private and hidden communities do not appear.
- [ ] **US-B2** Filter by topic, country and stage. The address can be shared.
- [ ] **US-B3** A community page answers "is this for me?", signed out and signed in.
- [ ] **US-C1** Join a public community; ask to join a private one, then withdraw.
- [ ] **US-C2** Approve and reject a request. Two managers decide the same one: the second is told.
- [ ] **US-C3** The person who asked sees the state and gets a notification.

## Content ([rules](../business/content.md))

- [ ] **US-D1** Read a feed as a member and as an outsider of a private community.
- [ ] **US-D2** Publish a post. A double click creates one.
- [ ] **US-D3** Comment. After leaving the community it is no longer possible.
- [ ] **US-D4** Edit and delete your own post; nobody else can edit it.
- [ ] **US-G1** Report a post. Community moderators never see who reported it.

## Staff ([rules](../business/governance.md))

- [ ] **US-G2** Decide a report as Content Mod, and in the community as its owner. A closed report cannot be decided again.
- [ ] **US-G3** Every decision above is in the audit log with its reason.
- [ ] **US-H1** Feature, freeze, restore and archive a community. A frozen one can be read, not written.
- [ ] **US-H2** Approve and reject a sponsored campaign. **Only seeded campaigns exist:** nobody can submit one; see [Gaps](#gaps-in-what-is-built).
- [ ] **US-H3** Suspend a user: their open browser stops working at once. Reactivate them.
- [ ] **US-H4** Grant and revoke a role as Super Admin. The last super admin stays.

## Everywhere

- [ ] **US-I1** Too many attempts give a message with a waiting time; no error shows technical details.

## Gaps in what is built

A flow that a person can start or expect, but not finish. Most important first.

| # | Gap | Who notices | Where |
| --- | --- | --- | --- |
| 1 | Sign-up says that an email is already registered (decided on 2026-12-25 to stop) | Anyone testing addresses | `/signup`, US-A4 |
| 2 | `/pricing` shows prices and member limits; nothing can be bought and no limit is enforced | Visitors, workspace owners | `/pricing`, `/billing` |
| 3 | Staff review sponsored campaigns, but no screen or endpoint submits one, and an approved one is not shown anywhere | Workspace owners | `/admin/campaigns`, US-H2 |
| 4 | Nobody is told about a decision on content: not the author whose post was hidden, not the person who reported it | Members | UC-18 |
| 5 | People cannot change their name or picture | Everyone | `/settings/account` |
| 6 | No reminder or email about an event | Workspace members | US-E6 |
| 7 | No limit on sign-in attempts per account, only per address; no second factor for staff | Security | [accounts](../business/accounts.md), [governance](../business/governance.md) |
| 8 | A task beyond the first 500 on a board cannot be opened from its link | Large projects | US-E4 |
| 9 | A workspace cannot suspend a member, archive itself or a project, or read its own audit log | Owners and admins | [workspaces](../business/workspaces.md) |

No automated test drives a whole journey through a browser. The tests cover rules, endpoints and screens one by one.

## Areas without a story

Tables exist, features do not. Each needs a story and a decision before work starts.

| Area | Tables that nothing uses |
| --- | --- |
| Selling plans and discounts | `billing_customers`, `plan_entitlements`, `promotions`, `promotion_plans`, `promotion_prices`, `promotion_redemptions` |
| Running paid campaigns | `promotion_placements`, `promotion_metrics_daily`, `promotion_order_invoices` |
| Startup profiles and connections | `startup_profiles`, `startup_connections` |
| Teams | `teams`, `team_memberships` |
| Task comments, labels and links | `issue_comments`, `issue_labels`, `issue_label_links`, `issue_links` |
| Event reminders | `event_reminders` |

Out of scope for the first version: mentor matching, file uploads, realtime collaboration, AI summaries.

## Keeping this current

`pnpm check:docs` fails when a story is missing here or listed twice. When a gap is closed, remove its row in the same commit. What is planned next is in the [delivery backlog](../architecture/backend-delivery-backlog.md).
