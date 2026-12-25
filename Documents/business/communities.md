# Communities and membership

A community is public-facing and belongs to a host workspace. **Being in a community gives no access to the host workspace, and the reverse is also true.** Stories: US-B1 to US-B3, US-C1 to US-C3. Posts and reports: [content.md](content.md). Actions by Spark staff: [governance.md](governance.md).

**Code:** `src/routes/communities/discovery.ts`, `src/routes/communities/membership.ts`, `src/routes/communities/management.ts`. **Screens:** `/communities`, `/communities/[slug]`, its `manage` and `request` pages, `/w/[slug]/communities`.

## Who can see and join

| Visibility | Found in discovery by | Posts readable by | How to join |
| --- | --- | --- | --- |
| public | everyone, also signed out | everyone | join at once |
| private | signed-in people | members | request, then a decision |
| hidden | nobody; members and the host's owners and admins see it in their own lists | members | added by a manager |

## Who may do what

| Action | Community owner | Community moderator | Host workspace owner or admin |
| --- | :---: | :---: | :---: |
| Decide requests, add members, remove a plain member | yes | yes | yes |
| Edit settings and visibility, change roles, remove a moderator or owner | yes | no | yes |
| Moderate posts and comments | yes | yes | no, unless also an owner or moderator here |

## Rules

| ID | Rule | Enforced by | Tested by |
| --- | --- | --- | --- |
| COM-1 | Only an owner or admin of a workspace can host a community there, at most 10 per workspace. The creator becomes its owner. | `ws_create_community`, `too_many_communities` | "creates communities hosted by a workspace" |
| COM-2 | The address (slug) is unique across Spark and never changes. | `ws_create_community` | "creates communities hosted by a workspace" |
| COM-3 | A community has 1 to 4 topics from the fixed list. | `check_community_topics` | "creates communities hosted by a workspace" |
| COM-4 | A hidden or archived community gives the same `404` as one that does not exist. | `can_read_community` | "hides hidden communities by slug" |
| COM-5 | Joining twice succeeds and changes nothing. | `ws_join_community` | "joins public communities once" |
| COM-6 | One pending request per person and community. After a rejection there is a 14-day wait. | `request_cooldown` | "enforces the rejection cooldown" |
| COM-7 | A request is decided once; two reviewers cannot both decide it. | `already_decided` | "decides each request exactly once" |
| COM-8 | An active community keeps at least one active owner. | `last_owner`, `check_community_owner` | "protects the last community owner" |
| COM-9 | Someone can be added directly only if they are an active member of the host workspace. This also approves their pending request. | `ws_add_community_member` | "adds hidden-community members from the host workspace only" |
| COM-10 | Making a private community public approves every pending request, unless the community is frozen. | `ws_update_community` | "approves pending requests when a community becomes public" |
| COM-11 | A frozen community takes no joins, requests, decisions or new members. Leaving still works. | `community_frozen`, `check_community_open` | "keeps requests pending when a frozen community becomes public" |
| COM-12 | Member and request lists never contain email addresses. | `ws_list_community_members` | "lists members, requests and communities without emails" |
| COM-13 | The person who asked never learns who decided. | `ws_list_my_community_requests` | "lists the caller's requests without reviewer ids" |

## Not built

- Archiving a community from the member side: only Spark staff can archive one.
- `community_membership_history` is an empty table and nothing writes it.
