# Billing and sponsored campaigns

**Nothing here can be bought yet.** The tables and their checks exist, staff can read billing figures and review campaigns, and the seed scripts fill in examples. There is no payment provider, no checkout and no screen where a workspace submits a campaign. `/billing` and the prices on `/pricing` are mockups.

**Code:** `src/routes/admin/billing.ts`, `src/routes/admin/campaigns.ts`. **Design:** [promotion-schema.md](../architecture/promotion-schema.md).

## Terms

- **Subscription:** a workspace's plan. **Promotion:** a discount on a subscription. **Sponsored campaign:** a paid placement for a community. Promotions never apply to campaigns.
- Money is stored as whole minor units plus a currency, and amounts in different currencies are never added.

## Rules the database already holds

| ID | Rule | Enforced by | Tested by |
| --- | --- | --- | --- |
| BIL-1 | A subscription without a payment provider is allowed only for a plan marked free. | `billing_kind` | "allows provider-free subscriptions only for explicitly free plans" |
| BIL-2 | A campaign is paid for only after it is approved. | `check_campaign_lifecycle` | "rejects payment before approval and requires cancellation after refund" |
| BIL-3 | Refunding an order cancels its campaign for good. | `check_campaign_lifecycle` | "requires atomic campaign cancellation when a paid order is refunded" |
| BIL-4 | Revenue figures count what was actually paid, kept apart by currency. | `staff_billing_revenue` | "serves admin insights: activity, engagement, retention, communities, users, reports and billing" |

## Open questions

- Which payment provider, plans, prices and limits? The limits shown on `/billing` (10 members, 3 projects) are not enforced anywhere.
- Refund amount and conditions for a paid campaign that is cancelled.
- Whether a placement is exclusive. The current design says no.
