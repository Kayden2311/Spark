# Private community and post

A workspace owner can host a private community, accept a membership request from an outsider, and let the approved member publish a post (`US-C1`, `US-C2`, `US-D2`).

## Sub-features

- `community-create-private` creates a `private` community under `/w/<slug>/communities/new`.
- `community-request-access` submits a pending membership request from a separate account.
- `community-request-approve` approves the request on `/communities/<slug>/manage`.
- `post-publish` publishes a post from the approved member's composer and verifies it in the feed API.

## How to get to it (user POV)

- Workspace owner opens `/w/<slug>/communities/new`, fills details, selects `Private`, chooses a topic, and clicks `Create community`.
- Non-member opens `/communities/<slug>`, clicks `Request access`, writes a message, and clicks `Send request`.
- Owner opens `/communities/<slug>/manage`, clicks `Approve <name>` under the `Requests` tab.
- Approved member opens `/communities/<slug>`, fills `Title` and `Body`, and clicks `Post`.

## Driving it with verify-spark

Preconditions:

- Verified owner and second account (Journeys 1 and 2 run automatically first).
- Run `pnpm verify --lane <n> --journey 4`.

- **Create private community.** Fill `Name`, `Address` (`verify-<runId>-circle`), `Tagline`, `Description`, check `Private`, select `B2B SaaS`, click `Create community`. Confirm `visibility === "private"` via `GET /api/v1/communities/<slug>`.
- **Request access.** As the second user, open `/communities/<slug>`, click `Request access`, fill message, click `Send request`. Confirm navigation to `/request/sent`.
- **Approve request.** As owner, open `/communities/<slug>/manage`, click `Approve Verify Member`, and verify toast `Verify Member is now a member.`.
- **Publish post.** As the newly approved member, reload `/communities/<slug>`, verify `You're a member`, fill `Title` and `Body`, click `Post`. Assert `POST /api/v1/communities/<id>/posts` returns `201`, post link is visible in the feed, and `GET /api/v1/communities/<id>/posts` includes the new post ID.
- **Proof.** Screenshots `j4-01` through `j4-05` and redacted API events in `summary.json`.

## Gotchas

- `Tagline` is capped at 90 characters and `Address` accepts 3–40 lowercase letters, numbers, or hyphens.
- At least one topic chip (`B2B SaaS`, etc.) is required before submitting.
- A host workspace owner can manage a private community without requesting access, so the request must come from the second account.
