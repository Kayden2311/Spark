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

- **Confirm outsider status.** Use a verified outsider account (`Verify Outsider`) and confirm it is absent from `GET /api/v1/workspaces/<workspaceId>/members`.
- **Create private community.** Fill `Name`, `Address` (`verify-<runId>-circle`), `Tagline`, `Description`, check `Private`, select `B2B SaaS`, click `Create community`. Confirm `visibility === "private"` via `GET /api/v1/communities/<slug>`.
- **Seed owner post.** As owner on `/communities/<slug>`, publish a private post so pre-approval checks test against real data. Confirm `201`, `author.id === owner.id`, and link visible.
- **Block before approval.** As the outsider, open `/communities/<slug>`, confirm `Request access` is visible and the owner's post title is absent. Confirm `GET /api/v1/communities/<id>/posts` returns `403 members_only` and `GET /api/v1/posts/<ownerPostId>` returns `404 post_not_found`.
- **Request access.** Click `Request access`, fill message, click `Send request`. Confirm navigation to `/request/sent` and re-confirm the pending requester still gets `403 members_only` on the feed and `404 post_not_found` on the owner's post.
- **Approve request.** As owner, open `/communities/<slug>/manage`, click `Approve Verify Outsider`, and verify toast `Verify Outsider is now a member.`. Confirm via `GET /api/v1/communities/<id>/members` that the approved outsider holds role `"member"`.
- **Read after approval and publish post.** As the newly approved outsider, open `/communities/<slug>`, verify `You're a member` and that the owner's post is now visible in the UI, `GET /api/v1/posts/<ownerPostId>` returns `200`, and `GET /api/v1/communities/<id>/posts` returns `200` including it. Then fill `Title` and `Body`, click `Post`. Assert `POST /api/v1/communities/<id>/posts` returns `201` with `author.id === outsider.id` and matching `communityId`, post link is visible in the feed, and `GET /api/v1/communities/<id>/posts` includes the new post ID.
- **Proof.** Screenshots `j4-01` through `j4-05` and redacted API events in `summary.json`.

## Gotchas

- `Tagline` is capped at 90 characters and `Address` accepts 3–40 lowercase letters, numbers, or hyphens.
- At least one topic chip (`B2B SaaS`, etc.) is required before submitting.
- A host workspace owner can manage a private community without requesting access, so the request must come from the second account.
