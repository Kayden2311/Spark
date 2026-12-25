# Posts, comments, reports and community moderation

Stories: US-D1 to US-D4, US-G1 to US-G3. Decisions by Spark staff: [governance.md](governance.md).

**Code:** `src/routes/communities/posts.ts`, `src/routes/communities/comments.ts`, `src/routes/communities/moderation.ts`. **Screens:** `/communities/[slug]`, `/communities/[slug]/posts/[postId]`, the Reports tab of `/communities/[slug]/manage`.

## States

- A post or comment is `visible`, `hidden` (by the community) or `hidden_by_staff` (GOV-11 in [governance.md](governance.md)). Rules about hidden content cover both. Deleting is separate and cannot be undone by the author.
- A report is `open`, then `resolved` or `dismissed`.

## Rules

| ID | Rule | Enforced by | Tested by |
| --- | --- | --- | --- |
| CNT-1 | Only active community members post and comment, and not while the community is frozen. | `ws_create_post`, `ws_create_comment` | "creates posts for active members only", "comments and notifies the post author" |
| CNT-2 | A post has a title up to 150 characters and a body up to 10,000. A comment has up to 2,000. | `ws_create_post`, `ws_create_comment` | "adds edited_at and body length checks" |
| CNT-3 | Only the author edits, while still a member, and not when the content is hidden or the community frozen. An edited post says so. | `not_author`, `content_hidden` | "edits own content with versions" |
| CNT-4 | The author can always delete their own content, even after leaving. Reports and moderation records about it stay. | `ws_delete_post`, `ws_delete_comment` | "deletes own content and keeps records" |
| CNT-5 | Hidden content is seen only by the community's owners and moderators. | `can_read_post` | "shows moderated content to community moderators only" |
| CNT-6 | Anyone signed in who can read something can report it, once while the report is open. Nobody reports their own content. | `already_reported`, `own_content` | "reports visible content once per reporter" |
| CNT-7 | Community moderators never see who reported. Only Spark staff do. | `community_report_queue` | "lists the community report queue without reporters" |
| CNT-8 | A moderator hides, restores or dismisses with a reason of 3 to 500 characters, and every decision leaves a record. | `ws_moderate_content` | "moderates community content with a record" |
| CNT-9 | Hiding resolves all open reports on that content. Restoring does not reopen or close any. | `ws_moderate_content` | "moderates community content with a record" |
| CNT-10 | A community moderator does not dismiss reports about their own content or restore it. Another moderator decides. Hiding it themselves is fine, once: reports that arrive afterwards stay open. | `ws_moderate_content`, `own_content` | "keeps a moderator from clearing reports on their own content" |
| CNT-11 | Limits per session in 10 minutes: 10 posts, 30 comments, 20 reports. | `memberRateKey` | "keys on the session token hash and falls back to the address" |

CNT-10 was extended to restoring on 2026-12-25, also for content hidden before that. In a community with a single moderator, what that person hid of their own stays hidden until there is a second one.

## Not built

- Telling the other moderators that someone hid their own reported content. Its reports leave the queue, and the post shows only that it is hidden, not by whom or why.
- Attachments (`post_attachments`, `media_assets`) and reactions (`post_reactions`) have tables but no feature.
