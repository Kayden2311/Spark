# Delivery backlog

What is done in one table, then only what is still missing. Rules already in force are in [business rules](../business/); endpoints that exist are in the [API reference](api.md).

## Done

| Phase | Scope | Migrations |
| --- | --- | --- |
| Foundation | Schema, sign-up, sign-in, sessions, staff console and dashboards | `0000`-`0013`, `0022` |
| Phase 1 | Workspaces, invitations, projects, tasks, planning, insights, schedule, notifications and email (US-E1 to US-E15, US-F1 to US-F5) | `0014`-`0021`, `0023`-`0029` |
| Phase 2 C1 | Community discovery, hosting and membership (US-B1 to US-B3, US-C1 to US-C3) | `0030`-`0031` |
| Phase 2 C2 | Posts, comments, reports and community moderation (US-D1 to US-D4, US-G1 to US-G3) | `0032`-`0038` |

## Next: Phase 3, accounts

Planned and approved, not started: [account security](../plans/2026-11-19-phase3-a1-account-security.md), then [OAuth](../plans/2026-11-19-phase3-a2-oauth.md). The migration numbers written in those plans are taken; use the next free ones.

- Email verification before an account can use Spark. Until then every email goes to an unproven address, and sign-up says when an email is already registered; hiding that is part of this item (decided 2026-12-25).
- Password reset, change password, seeing and ending sessions.
- Google and GitHub sign-in, with linking and unlinking.
- A sign-in limit per account. Today the limits are per client address only.
- Editing one's own profile (`PATCH /api/v1/me`).

Requirements: link a provider by its subject, never by email alone; strict redirect allowlists; the answer to a reset request never says whether the email exists. Sign-up currently does say so, and stops with this work: see [accounts](../business/accounts.md#approved-not-built).

## Decisions needed first

A disagreement between two rules, or between a document and the code, goes under "Conflicts" in the domain file of the [business rules](../business/) and is listed here.

- May a moderator restore their own content? See [content](../business/content.md#conflicts).

## Later, by area

- **Workspaces:** teams, startup profiles, a public startup directory, connections between startups, suspending a member, archiving a workspace, showing the audit log. The public directory needs a narrow projection and its own limit.
- **Projects:** epics, subtasks, labels, links and comments on tasks, custom transitions, archiving a project, looking a task up by its key.
- **Schedule:** reminders before an event and email about events.
- **Notifications:** real-time push (check authorization again for every connection and event), unsubscribe links, bounce handling.
- **Communities:** attachments, reactions, archiving by the community itself.
- **Operations:** a cleanup job for `scheduled_emails`, `email_deliveries` and old notifications; email idempotency keys with the provider; a ruleset on `main` that requires the [checks](../automation/pull-requests.md#what-github-enforces); the [hosting checklist](../deployment/hosting-checklist.md).

## Billing and sponsored campaigns

Nothing is sold yet; see [billing and promotion](../business/billing-and-promotion.md) for the open questions. When it is built:

- Verify a payment provider's signature before parsing or storing an event, drop repeated events by their id, and process them through the outbox.
- Use idempotency keys for checkout, redeeming a promotion and creating an order.
- Never trust a price, plan, discount or campaign status sent by a browser. Load it on the server and check approval, payment and state there.
- Resolve an uncertain charge with the provider before allowing another one.
- Never cache checkout, invoices, subscriptions or campaign management, and give webhooks, redeeming, checkout and campaign submission strict limits.

## For every new resource

Follow [REST and Clean Architecture](rest-clean-compliance.md). A write owns its transaction, including its audit and outbox rows. Test the success path, validation, missing session, missing permission, another tenant on a reused connection, and its conflicts and retries, using the runtime database role. Then add the rule to its [business file](../business/) and the endpoint to the [API reference](api.md).

Before a remote deployment, configure and check secrets, cookies, trusted proxies, HTTPS, database roles, Redis failure behavior, migrations, the worker, monitoring and restore on the target. Local tests do not prove any of these.
