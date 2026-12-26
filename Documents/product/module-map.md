# Module map

The whole product on one page: what each module holds, what exists, and what is missing. **Plans start here:** pick a module, write its stories, then one plan in `Documents/plans` for the unticked lines.

A ticked box means the code exists. It does not mean that a person has accepted it; that is tracked per story in [business-coverage.md](business-coverage.md). Two or more unticked lines that need the same groundwork belong in one plan.

| # | Module | State | Needs first |
| --- | --- | --- | --- |
| 1 | [Accounts and profile](#1-accounts-and-profile) | Mostly built | |
| 2 | [Communities, signed in and out](#2-communities-signed-in-and-out) | Mostly built; no home after sign-in | |
| 3 | [Community content](#3-community-content) | Core built | 15 for attachments |
| 4 | [Realtime connection](#4-realtime-connection) | Not started | |
| 5 | [Chat](#5-chat) | Not started | 4 |
| 6 | [Workspace and members](#6-workspace-and-members) | Mostly built | |
| 7 | [Projects and tasks](#7-projects-and-tasks) | Core built, collaboration missing | 15 for attachments |
| 8 | [Planning](#8-planning) | Built | |
| 9 | [Insights](#9-insights) | Built | |
| 10 | [Calendar](#10-calendar) | Mostly built | |
| 11 | [Notifications and email](#11-notifications-and-email) | Mostly built | 4 for live delivery |
| 12 | [Moderation and staff console](#12-moderation-and-staff-console) | Mostly built | |
| 13 | [Startup profiles and network](#13-startup-profiles-and-network) | Tables only | |
| 14 | [Plans, payment and campaigns](#14-plans-payment-and-campaigns) | Tables and staff screens only | A payment provider |
| 15 | [Files](#15-files) | Not started | A storage choice |
| 16 | [Launch and operations](#16-launch-and-operations) | Local only | A host |

## 1. Accounts and profile

- [x] Sign up, sign in, sign out; Google and GitHub
- [x] Confirm the email, reset and change the password
- [x] See and end sessions, connect and disconnect providers
- [ ] Sign-up that does not disclose a registered email
- [ ] Edit my name and picture (the time zone is already in the notification settings)
- [ ] Delete my account and get my data
- [ ] Sign-in limit per account; second factor for staff

## 2. Communities, signed in and out

- [x] Discover, search and filter; community page
- [x] Join, request, withdraw, leave; review requests
- [x] Create a community, its settings, members and roles
- [ ] **A home after sign-in for someone without a workspace.** Today sign-in always leads to a workspace, and a person who only wants communities is asked to create one
- [ ] One feed of what is new in all my communities
- [ ] The communities inside the signed-in app, with its navigation and unread marks, instead of the public site's
- [ ] A member list and member profiles that members can see
- [ ] Community events
- [ ] Invite someone to a community by link or email

## 3. Community content

- [x] Posts and comments: write, edit, delete
- [x] Report, hide, restore
- [ ] Reactions
- [ ] Replies to a comment, mentions
- [ ] Pin a post, search inside a community
- [ ] Attachments
- [ ] Turn a post into a task. The landing page promises that conversations become owned tasks; nothing does this

## 4. Realtime connection

Shared by chat, notifications and the board. A browser cannot open a plain TCP socket; WebSocket runs on top of TCP and is what a browser offers.

- [ ] One authenticated WebSocket per tab, closed when the session ends
- [ ] Permission checked for every channel and again for every delivery, so one workspace never sees another
- [ ] Several API processes share messages through Redis
- [ ] Reconnect and fetch what was missed; limits per person
- [ ] Load test and a target for delivery time

## 5. Chat

- [ ] Channels in a workspace
- [ ] Channels in a community
- [ ] Direct messages between two people, and who may start one
- [ ] History with pages, unread counts, edit and delete
- [ ] Typing and online state
- [ ] Mentions with a notification
- [ ] Report a message, block a person; staff and moderators decide as they do for posts
- [ ] Frozen communities, suspended people and people who left lose access at once
- [ ] Turn a message into a task
- [ ] Files and images

## 6. Workspace and members

- [x] Create, rename, switch between workspaces
- [x] Invite by email, accept, resend, revoke
- [x] Roles, remove a member, leave
- [ ] Suspend a member, archive the workspace
- [ ] The workspace's own audit log on a screen
- [ ] Teams inside a workspace

## 7. Projects and tasks

- [x] Projects with Scrum, Kanban or Waterfall
- [x] Board, columns, limits, drag and drop, conflict check
- [x] Tasks: type, priority, assignee, points, due date, history
- [ ] Comments on a task, with mentions
- [ ] Search and filters on the board (assignee, type, priority, text)
- [ ] Labels
- [ ] Epics and subtasks
- [ ] Links between tasks (blocks, relates to)
- [ ] Attachments
- [ ] The board updates by itself when a teammate changes it
- [ ] My tasks across projects
- [ ] Archive a project; open any task by its key

## 8. Planning

- [x] Backlog and sprints with goal, commitment and carry-over
- [x] Phases, baseline, milestones
- [x] Switch methodology without losing tasks

## 9. Insights

- [x] Progress, forecast, burndown, velocity, cycle time, workload by member
- [x] Workspace overview
- [ ] Export as a file

## 10. Calendar

- [x] Week view with events and deadlines
- [x] Invite, answer, move, cancel
- [ ] Reminder before an event, email about events
- [ ] Repeating events
- [ ] Month view, export to another calendar

## 11. Notifications and email

- [x] Inbox, unread count, mark as read
- [x] Email for invitations and assignments, daily reminder, weekly digest
- [x] Choose which emails arrive
- [ ] Arrive at once instead of every 30 seconds
- [ ] Tell the author and the reporter about a moderation decision
- [ ] Unsubscribe link, bounced addresses

## 12. Moderation and staff console

- [x] Reports, communities, users, staff roles, audit log
- [x] Analytics, system health, billing figures
- [ ] Hide content that nobody reported
- [ ] Appeal a decision

## 13. Startup profiles and network

- [ ] A public startup profile: what it does, stage, topics, team
- [ ] A directory of startups with search
- [ ] Connections between startups
- [ ] Mentor matching (later)

## 14. Plans, payment and campaigns

- [x] Staff review campaigns and see billing figures (examples from the seed data)
- [ ] Decide provider, plans, prices and limits
- [ ] Checkout, invoices, upgrade and cancel
- [ ] Enforce the limits of a plan
- [ ] Submit, pay for and show a sponsored campaign
- [ ] Until then: `/pricing` and `/billing` promise nothing that does not exist

## 15. Files

- [ ] Choose storage; upload with limits on size and type
- [ ] Private files follow the permissions of what they belong to
- [ ] Pictures for people, communities and workspaces
- [ ] Clean up files that nothing uses

## 16. Launch and operations

- [x] Checks on every pull request, required for `main`
- [ ] Automated journeys through a real browser
- [ ] A person accepts every story in [business-coverage.md](business-coverage.md)
- [ ] First deployment: [hosting checklist](../deployment/hosting-checklist.md)
- [ ] Monitoring, backups and a tested restore
- [ ] Clean-up of old notifications and email records

## Suggested order

| Step | Plan | Why now |
| --- | --- | --- |
| 0 | [Admin console in the member app's look](../plans/2026-12-26-admin-member-look.md) (12) | Asked for first, on 2026-12-26; no new features |
| 1 | Home after sign-in and my profile (2, 1) | The first thing every person meets; small |
| 2 | Tasks as a team tool: comments, search and filters, labels (7) | Daily use; `issue_comments` and `issue_labels` already exist |
| 3 | Realtime connection, proven with live notifications (4, 11) | Groundwork for chat; a smaller risk to try first |
| 4 | Chat in workspaces, then communities, then direct messages (5) | Needs step 3 |
| 5 | Files (15), then attachments in 3, 5 and 7 | One solution for all of them |
| 6 | Epics and subtasks, event reminders, moderation notices (7, 10, 11) | Completes what exists |
| 7 | Startup profiles and network (13) | The core of the product idea; needs product decisions |
| 8 | Plans, payment, campaigns (14) | Needs a provider and prices |

Module 16 runs alongside all of them.

## Decisions a person has to make

1. **Chat changes the scope.** [context.md](../context.md) and [user-stories.md](user-stories.md) still call realtime collaboration and file uploads later work. Change both together with the first chat plan.
2. **Who may send a direct message:** anyone, people who share a community, or people who share a workspace?
3. **How long chat is kept,** and whether a workspace owner may read or export it. Suggested: until deleted, and nobody outside a channel reads it except for a reported message.
4. **Where someone lands after sign-in** who belongs to both workspaces and communities.
