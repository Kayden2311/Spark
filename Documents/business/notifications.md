# Notifications and email

The inbox at `/notifications` is always on. Emails are a choice, except invitations. Stories: US-F1 to US-F5.

**Code:** `src/routes/workspace/notifications.ts` (inbox and preferences), `src/worker.ts`, `src/modules/outbox`, `src/modules/jobs`, `src/modules/email`. **Screens:** `/notifications`, `/settings/notifications`.

## What notifies whom

| Kind | Who gets it |
| --- | --- |
| `invitation_accepted` | The person who sent the invitation |
| `issue_assigned` | The new assignee, unless they assigned themselves |
| `sprint_started` | Assignees of committed tasks, except the person who started the sprint |
| `event_invited`, `event_rescheduled`, `event_cancelled` | The event's attendees, except the person who acted |
| `community_request_received` | The community's active owners and moderators (not the host workspace's owners and admins) |
| `community_request_approved`, `community_request_rejected` | The person who asked to join |
| `post_commented` | The post's author, unless they commented themselves |

## Emails

| Email | When | Can be turned off |
| --- | --- | :---: |
| Workspace invitation | When sent or resent | no |
| Task assigned to you | Soon after the assignment | yes |
| Work that is due | 08:00 in the person's time zone, only when something is due | yes |
| Weekly digest of each workspace | Monday 08:00 in the person's time zone | yes |

## Rules

| ID | Rule | Enforced by | Tested by |
| --- | --- | --- | --- |
| NTF-1 | A person reads only their own notifications, and only from workspaces they still belong to. Leaving a workspace hides its notifications, and coming back shows them again. Community and post notifications also reach people outside the host workspace. | `ws_list_notifications` | "lists only the actor's visible notifications" |
| NTF-2 | A notification is written in the same transaction as what caused it: both happen or neither does. | `notifications` | "rolls back notifications with the transaction" |
| NTF-3 | Marking as read can be repeated safely. "Mark all" stops at the moment the list was loaded, so newer ones stay unread. | `ws_mark_notification_read`, `ws_mark_notifications_read` | "marks all read before an instant" |
| NTF-4 | Email choices are per person, on by default, and never affect the inbox. | `ws_set_notification_preferences` | "stores preferences and time zone" |
| NTF-5 | The assignment email goes to the latest assignee only: at most one per task and person in 10 minutes and 20 per person in an hour. | `worker_task_assigned_email` | "bounds assignment emails per recipient" |
| NTF-6 | Every email re-reads the facts when it is sent. If the person left, the task moved on or the choice was turned off, nothing is sent. | `worker_task_assigned_email`, `worker_due_reminder_email` | "re-reads the work at send time" |
| NTF-7 | One reminder per person and day, one digest per person, workspace and week. A missed day is never sent late. | `scheduled_emails` | "catches up later the same local day and never sends for a past day" |
| NTF-8 | Delivery is at least once: after a crash an email can arrive twice. | `worker_claim_outbox` | "claims each outbox row once across concurrent workers" |
| NTF-9 | An event is given up after 8 failed attempts, a scheduled email after 5. | `worker_fail_outbox`, `worker_settle_scheduled_email` | "retries failed deliveries and dead-letters after eight attempts", "gives up after five attempts and bounds crashed claims" |

## Known limits

- Each scheduled job sends 5 emails a minute, about 300 an hour. What is still unsent at local midnight is dropped.
- After a worker dies in the middle of a send, the email is retried when its 5-minute lease ends.
- "Completed last week" in the digest credits the assignee of the finished task, not the person who moved the card.
- Digest project progress follows `INS-10` in [insights.md](insights.md), noting tasks without points when a project is scored in points.
- The inbox polls every 30 seconds instead of pushing, and the unread count stops at 100.

## Not built

- Unsubscribe links and bounce handling.
- `email_deliveries` rows are never deleted. A retention period is needed before production.
