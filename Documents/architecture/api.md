# API reference

Every endpoint of the public API. The rules that all of them share (errors, `If-Match`, `Idempotency-Key`, caching, cursors) are in [rest-clean-compliance.md](rest-clean-compliance.md); the business rules behind them are in [Documents/business](../business/).

- Paths start with `/api/v1`, except `GET /health`.
- "Versioned" means the write needs `If-Match` and answers `412 version_mismatch` with `current` when stale.
- Writes are limited to 30 a minute per client address unless the table says otherwise. The limits on creating posts, comments and reports count per session instead.
- Until a person confirms their email, member and staff endpoints answer `403 email_unverified`, and community reads treat them as signed out. The account endpoints are forwarded to the auth process.
- An id that is unknown and an id the caller may not see give the same `404`.
- A clash between two changes answers `503 retry_later` with `Retry-After: 1`; send the same request again. The OAuth start and callback redirect to the login page instead.
- `Spark_Core/backend/tests/api-docs.test.ts` fails when this list and the running API differ.

## Accounts

| Endpoint | Purpose | Notes |
| --- | --- | --- |
| `GET /health` | Process health | No limit, no session |
| `POST /auth/password/sign-up` | Create an account and sign in | Forwarded to the auth process; 5 a minute per address |
| `POST /auth/password/sign-in` | Sign in | Forwarded to the auth process; 10 a minute per address |
| `POST /auth/sign-out` | End this session | |
| `POST /auth/email-verification` | Send the confirmation email again | `202`; 3 an hour per person |
| `POST /auth/email-verification/confirm` | Confirm an email with the emailed token | No session; 10 in 10 minutes; `410 token_expired` |
| `POST /auth/email-verification/invitation` | Confirm an email with an emailed invitation | 10 in 10 minutes; `409 email_mismatch` for another address |
| `POST /auth/password/forgot` | Ask for a reset link | No session; always `202`; 5 an hour per address, 3 an hour per email |
| `POST /auth/password/reset` | Set a new password with the emailed token | No session; 10 in 10 minutes; ends every session |
| `POST /auth/password/change` | Change or set my password | 5 in 10 minutes per person; ends my other sessions |
| `GET /auth/sessions` | Where I am signed in | |
| `DELETE /auth/sessions/{id}` | End one of my sessions | |
| `POST /auth/sessions/revoke-others` | End all my other sessions | |
| `GET /auth/oauth/providers` | Google and GitHub, and whether each is enabled | No session |
| `GET /auth/oauth/{provider}/start` | Go to the provider | A page visit, answers redirects; `intent=link` connects it to my account; 20 in 10 minutes |
| `GET /auth/oauth/{provider}/callback` | Return from the provider | A page visit, answers redirects; 30 in 10 minutes |
| `GET /auth/oauth/signup` | The profile to confirm before the account is created | Needs the sign-up cookie; `410 signup_expired` |
| `POST /auth/oauth/signup` | Create the account and sign in | Needs the sign-up cookie; 10 in 10 minutes |
| `GET /auth/identities` | Providers connected to my account | |
| `DELETE /auth/identities/{provider}` | Disconnect a provider | `409 last_sign_in_method` |
| `GET /auth/oauth/mock/authorize` | Sign-in form of the development provider | Not in production |
| `POST /auth/oauth/mock/authorize` | Submit that form | Not in production |
| `GET /me` | The signed-in person, their platform roles and whether their email is confirmed | |

## Workspaces, members, invitations

| Endpoint | Purpose | Notes |
| --- | --- | --- |
| `POST /workspaces` | Create a workspace | 5 an hour |
| `GET /workspaces` | Workspaces I belong to | |
| `GET /workspaces/{workspaceId}` | One workspace | |
| `GET /workspaces/by-slug/{slug}` | One workspace by address | |
| `PATCH /workspaces/{workspaceId}` | Rename | Versioned |
| `GET /workspaces/{workspaceId}/members` | Members | |
| `PATCH /workspaces/{workspaceId}/members/{userId}` | Change a role | |
| `DELETE /workspaces/{workspaceId}/members/{userId}` | Remove a member, or leave | |
| `POST /workspaces/{workspaceId}/invitations` | Invite by email | 20 in 10 minutes; never returns the token |
| `GET /workspaces/{workspaceId}/invitations` | Invitations, by status | |
| `POST /workspaces/{workspaceId}/invitations/{invitationId}/resend` | Send again with a new link | `202`; 20 in 10 minutes |
| `DELETE /workspaces/{workspaceId}/invitations/{invitationId}` | Revoke | |
| `POST /invitations/preview` | What an invitation link leads to | No session; 10 a minute |
| `POST /invitations/accept` | Join the workspace | 10 a minute; `403 recipient_mismatch` for another account |

## Projects and tasks

| Endpoint | Purpose | Notes |
| --- | --- | --- |
| `GET /methodologies` | Scrum, Kanban and Waterfall templates | No session |
| `POST /workspaces/{workspaceId}/projects` | Create a project | 20 an hour |
| `GET /workspaces/{workspaceId}/projects` | Projects | |
| `GET /workspaces/{workspaceId}/projects/by-key/{key}` | One project by key | |
| `GET /projects/{projectId}` | One project | |
| `PATCH /projects/{projectId}` | Edit settings | Versioned |
| `PATCH /projects/{projectId}/statuses/{statusId}` | Rename a column, set its limit | Versioned by the project |
| `GET /projects/{projectId}/board` | Board | At most 500 cards, then `truncated` |
| `GET /projects/{projectId}/issues` | Task list | Filters: status, assignee, title search, archived; cursor pages |
| `POST /projects/{projectId}/issues` | Create a task | Optional `Idempotency-Key` |
| `GET /issues/{issueId}` | One task | |
| `PATCH /issues/{issueId}` | Edit, move, rank, assign, plan, archive | Versioned; 120 a minute |
| `GET /issues/{issueId}/events` | Task history | |

## Planning

| Endpoint | Purpose | Notes |
| --- | --- | --- |
| `GET /projects/{projectId}/sprints` | Open sprints and the last 50 finished | |
| `POST /projects/{projectId}/sprints` | Create a sprint | |
| `GET /sprints/{sprintId}` | One sprint | |
| `PATCH /sprints/{sprintId}` | Edit a sprint | Versioned |
| `POST /sprints/{sprintId}/start` | Start | Versioned |
| `POST /sprints/{sprintId}/complete` | Complete and carry open tasks over | Versioned |
| `GET /projects/{projectId}/plan` | Phases, milestones, methodology periods | |
| `PUT /projects/{projectId}/phases` | Save the phase plan | Versioned by the project |
| `POST /projects/{projectId}/baseline` | Re-baseline with a reason | Versioned by the project |
| `POST /projects/{projectId}/milestones` | Create a milestone | |
| `GET /milestones/{milestoneId}` | One milestone | |
| `PATCH /milestones/{milestoneId}` | Edit, complete, reopen | Versioned |
| `POST /projects/{projectId}/methodology` | Switch methodology with a column mapping | Versioned by the project |

## Insights

Read-only, for every active member. `days` is 7 to 180 UTC days ending today, 30 by default. `period` is a methodology period id, the open one by default.

| Endpoint | Purpose | Notes |
| --- | --- | --- |
| `GET /projects/{projectId}/insights/summary` | Done against plan, forecast, overdue | `days`; at most 20 overdue; returns `unestimatedCount` and `openCount` for the same scope |
| `GET /projects/{projectId}/insights/members` | Completion by member | `days` |
| `GET /projects/{projectId}/insights/flow` | Created, done, cumulative flow, switch markers | `days` |
| `GET /projects/{projectId}/insights/cycle-time` | Cycle and lead time | `days`; at most 500 points |
| `GET /projects/{projectId}/insights/aging-wip` | Open tasks in progress, column limits | At most 200 |
| `GET /projects/{projectId}/insights/velocity` | Last 6 completed sprints | `period` |
| `GET /projects/{projectId}/insights/schedule` | Phase variance and milestones | `period` |
| `GET /sprints/{sprintId}/burndown` | Burndown | `409 sprint_missing_dates` without dates |
| `GET /workspaces/{workspaceId}/insights` | All projects, members, activity | `days`; at most 50 overdue; returns `unestimatedCount` per project for the same scope |

## Schedule

| Endpoint | Purpose | Notes |
| --- | --- | --- |
| `GET /workspaces/{workspaceId}/calendar` | Events and deadlines | `from`, `to` (at most 62 days), `tz`; at most 500 of each, then `truncated` |
| `POST /workspaces/{workspaceId}/calendar-events` | Create an event | At most 50 invited |
| `GET /calendar-events/{eventId}` | One event | |
| `PATCH /calendar-events/{eventId}` | Edit | Versioned; clearing `projectId` needs `issueId: null` too |
| `POST /calendar-events/{eventId}/cancel` | Cancel | Versioned |
| `PUT /calendar-events/{eventId}/attendees/me` | Answer an invitation | `403 not_invited` |

## Notifications

| Endpoint | Purpose | Notes |
| --- | --- | --- |
| `GET /notifications` | My inbox, newest first | `unread`, `cursor`, `limit` 1 to 100 |
| `GET /notifications/unread-count` | Unread, capped at 100 | 120 a minute; the screens poll every 30 seconds |
| `PATCH /notifications/{notificationId}` | Mark one as read | 120 a minute |
| `PATCH /notifications` | Mark all as read up to `before` | |
| `GET /me/notification-preferences` | Email choices and time zone | |
| `PUT /me/notification-preferences` | Save them | |

## Communities

| Endpoint | Purpose | Notes |
| --- | --- | --- |
| `GET /communities` | Discovery | Works signed out; `q`, `topic`, `country`, `stage`, `cursor`, `limit` 1 to 50 |
| `GET /communities/filters` | Filter values with counts | Works signed out |
| `GET /communities/{slug}` | One community | Works signed out |
| `GET /me/communities` | Communities I belong to | |
| `POST /workspaces/{workspaceId}/communities` | Host a community | 10 an hour |
| `GET /workspaces/{workspaceId}/communities` | Communities hosted here | |
| `PATCH /communities/{communityId}` | Edit settings and visibility | Versioned |
| `POST /communities/{communityId}/join` | Join a public community | 20 in 10 minutes |
| `POST /communities/{communityId}/requests` | Ask to join a private one | 20 in 10 minutes; `409 request_cooldown` with `retryAfter` |
| `GET /communities/{communityId}/requests` | Requests to decide | Managers |
| `GET /me/community-requests` | My requests | |
| `DELETE /community-requests/{requestId}` | Withdraw my request | 20 in 10 minutes |
| `POST /community-requests/{requestId}/decision` | Approve or reject | Managers |
| `GET /communities/{communityId}/members` | Members | |
| `POST /communities/{communityId}/members` | Add a host workspace member | Managers |
| `PATCH /communities/{communityId}/members/{userId}` | Change a role | |
| `DELETE /communities/{communityId}/members/{userId}` | Remove a member, or leave | |
| `GET /communities/{communityId}/member-candidates` | Host workspace members who can be added | Managers |

## Posts, comments and reports

| Endpoint | Purpose | Notes |
| --- | --- | --- |
| `GET /communities/{communityId}/posts` | Feed, newest first | 1 to 50 a page; excerpts of 400 characters |
| `POST /communities/{communityId}/posts` | Publish | Optional `Idempotency-Key`; 10 in 10 minutes |
| `GET /posts/{postId}` | One post | |
| `PATCH /posts/{postId}` | Edit my post | Versioned |
| `DELETE /posts/{postId}` | Delete my post | |
| `GET /posts/{postId}/comments` | Comments, oldest first | |
| `POST /posts/{postId}/comments` | Comment | Optional `Idempotency-Key`; 30 in 10 minutes |
| `PATCH /comments/{commentId}` | Edit my comment | Versioned |
| `DELETE /comments/{commentId}` | Delete my comment | |
| `POST /posts/{postId}/reports` | Report a post | 20 in 10 minutes; `201` new, `200` repeated |
| `POST /comments/{commentId}/reports` | Report a comment | As above |
| `GET /communities/{communityId}/reports` | Open reports of one community | Community owners and moderators; no reporter. `target.isAuthor` marks what the caller wrote |
| `POST /posts/{postId}/moderation` | Hide, dismiss or restore | Community owners and moderators; works while frozen. `403 own_content` for dismissing reports on one's own content, or restoring it |
| `POST /comments/{commentId}/moderation` | Hide, dismiss or restore | As above |

## Staff

Every write needs a `reason`. Who may call what: [governance.md](../business/governance.md).

| Endpoint | Purpose |
| --- | --- |
| `GET /admin/overview` | Counts and what needs attention |
| `GET /admin/system` | Service status |
| `GET /admin/system/health` | Traffic, errors, response times (in memory, reset on restart) |
| `GET /admin/analytics/activity` | Active people, sign-ups, content by day |
| `GET /admin/analytics/engagement` | Activity by weekday and hour |
| `GET /admin/analytics/retention` | Weekly cohorts |
| `GET /admin/analytics/top-communities` | Ranking by activity or new members |
| `GET /admin/users` | Search users |
| `GET /admin/users/{id}` | One user |
| `GET /admin/users/{id}/activity` | Their activity |
| `GET /admin/users/{id}/sessions` | Their sessions |
| `PATCH /admin/users/{id}/status` | Suspend or restore |
| `POST /admin/users/{id}/roles` | Grant a staff role |
| `DELETE /admin/users/{id}/roles/{role}` | Revoke a staff role |
| `GET /admin/communities` | Communities |
| `GET /admin/communities/stats` | Health counts and daily growth |
| `GET /admin/communities/{id}` | One community |
| `POST /admin/communities/{id}/actions` | Feature, freeze, archive and their opposites |
| `GET /admin/reports` | Report queue |
| `GET /admin/reports/stats` | Backlog, reasons, top communities |
| `GET /admin/reports/{id}` | One report |
| `GET /admin/reports/{id}/context` | Author and community context |
| `GET /admin/reports/{id}/preview` | The reported content |
| `POST /admin/reports/{id}/actions` | `hide`, `restore` (keep it) or `dismiss` an open report. `show_again` on a resolved report while staff hide the content, otherwise `409 not_hidden`. `403 own_content` for clearing one's own content |
| `GET /admin/campaigns` | Campaigns to review |
| `GET /admin/campaigns/{id}` | One campaign |
| `POST /admin/campaigns/{id}/review` | Approve or reject. `403 own_workspace` for a member of the advertiser's workspace |
| `GET /admin/billing/overview` | Revenue snapshot |
| `GET /admin/billing/mrr` | Monthly recurring revenue by currency |
| `GET /admin/billing/subscriptions` | Subscriptions |
| `GET /admin/billing/invoices` | Invoices |
| `GET /admin/audit-logs` | Staff audit log |
