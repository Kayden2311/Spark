# Schedule: events and deadlines

The calendar shows team events plus deadlines derived from the work. Story: US-E6.

**Code:** `src/routes/workspace/schedule.ts`. **Screen:** `/w/[slug]/schedule`.

## Rules

| ID | Rule | Enforced by | Tested by |
| --- | --- | --- | --- |
| SCH-1 | Any active member may create an event, becomes its organizer and always attends. | `ws_create_event` | "creates an event with attendees" |
| SCH-2 | Everyone in the workspace sees every event. Only the organizer, owners and admins may edit or cancel it. | `ws_update_event`, `ws_cancel_event` | "edits an event with optimistic concurrency" |
| SCH-3 | An event lasts 5 minutes to 14 days and has at most 50 invited people, all active members. | `check_event_fields` | "validates event input" |
| SCH-4 | Changing the time resets every answer except the organizer's and tells the attendees. | `event_rescheduled` | "rescheduling resets responses and notifies" |
| SCH-5 | Only invited people may answer: accepted, declined or tentative. | `not_invited` | "responds to an invitation" |
| SCH-6 | A cancelled event stays visible and can never change again. | `event_cancelled` | "cancels an event" |
| SCH-7 | Deadlines are not stored: open tasks' due dates, planned or active sprints' ends and open milestones, from projects that are not archived. | `calendar_events` | "selects task, sprint and milestone dates by calendar date in the viewer's zone" |
| SCH-8 | Task and milestone dates are calendar dates and never shift with the time zone. A sprint ends on its UTC day. | `src/routes/workspace/schedule.ts` | "selects task, sprint and milestone dates by calendar date in the viewer's zone" |
| SCH-9 | A task can be linked only together with its project. | `calendar_events_issue_project` | "validates event input" |

## Not built

- Reminders before an event and email about events. The `event_reminders` table is unused.
