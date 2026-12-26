import { randomBytes } from "node:crypto";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function randomPassword() {
  return `Vrf!${randomBytes(12).toString("base64url")}9a`;
}

async function waitForMailpitLink(mailpitUrl, recipient, expectedOrigin, pathPattern, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  const target = recipient.toLowerCase();
  while (Date.now() < deadline) {
    const listRes = await fetch(`${mailpitUrl}/api/v1/messages?limit=50`, { signal: AbortSignal.timeout(5_000) });
    if (listRes.ok) {
      const list = await listRes.json();
      const match = (list.messages || []).find((msg) =>
        (msg.To || []).some((addr) => String(addr.Address || "").toLowerCase() === target),
      );
      if (match) {
        const msgRes = await fetch(`${mailpitUrl}/api/v1/message/${encodeURIComponent(match.ID)}`, {
          signal: AbortSignal.timeout(5_000),
        });
        if (msgRes.ok) {
          const detail = await msgRes.json();
          const raw = `${detail.Text || ""}\n${detail.HTML || ""}`;
          const found = raw.match(pathPattern);
          if (found) {
            const url = new URL(found[0].replace(/&amp;/g, "&"));
            assert(
              url.origin === expectedOrigin,
              `Email link origin mismatch: got ${url.origin}, expected ${expectedOrigin}`,
            );
            return { url: url.toString(), subject: match.Subject || "", messageId: match.ID };
          }
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`Timed out waiting for email to ${recipient} in Mailpit matching ${pathPattern}`);
}

async function apiFetch(page, path, init = {}) {
  return page.evaluate(
    async ({ reqPath, method, body, headers }) => {
      const res = await fetch(`/api/v1${reqPath}`, {
        method,
        credentials: "include",
        headers: {
          Accept: "application/json",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const contentType = res.headers.get("content-type") || "";
      const json = contentType.includes("json") ? await res.json().catch(() => null) : null;
      return { status: res.status, etag: res.headers.get("etag"), json };
    },
    { reqPath: path, method: init.method || "GET", body: init.body, headers: init.headers || {} },
  );
}

async function signUpAndVerifyOwner(page, recorder, record, ctx) {
  await page.goto(`${ctx.baseUrl}/signup`, { waitUntil: "domcontentloaded" });
  await page.getByLabel(/Full name or founder handle/i).waitFor({ state: "visible", timeout: 20_000 });
  await recorder.shot(record, page, "01-signup-before");

  await page.getByLabel(/Full name or founder handle/i).fill(ctx.owner.displayName);
  await page.getByLabel(/Work email/i).fill(ctx.owner.email);
  await page.getByLabel(/^Password/i).fill(ctx.owner.password);
  await page.getByRole("button", { name: "Create account" }).click();

  await page.waitForURL("**/verify-email", { timeout: 20_000 });
  await page.getByRole("heading", { name: "Check your inbox" }).waitFor({ state: "visible", timeout: 10_000 });
  await recorder.shot(record, page, "02-verify-pending");
  recorder.step(record, "Signed up and reached /verify-email");

  const mail = await waitForMailpitLink(
    ctx.mailpitUrl,
    ctx.owner.email,
    ctx.baseUrl,
    /https?:\/\/[^\s"'<>]+\/verify-email#token=[0-9a-f]{64}/i,
  );
  recorder.step(record, "Verification email received in Mailpit", { subject: mail.subject });

  // A real email link opens a fresh document load; calling goto on the same path with only a #hash change does not remount React.
  await page.goto("about:blank");
  await page.goto(mail.url, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Email confirmed" }).waitFor({ state: "visible", timeout: 15_000 });
  assert(!page.url().includes("#token="), "Verification token was not stripped from the address bar");
  await recorder.shot(record, page, "03-email-confirmed");

  await page.getByRole("link", { name: "Continue" }).click();
  await page.waitForURL("**/workspace", { timeout: 15_000 });
  await recorder.shot(record, page, "04-workspace-reached");

  const me = await apiFetch(page, "/me");
  assert(me.status === 200, `GET /api/v1/me failed with HTTP ${me.status}`);
  assert(
    me.json?.user?.email?.toLowerCase() === ctx.owner.email.toLowerCase(),
    `Expected signed-in user email ${ctx.owner.email}, got ${me.json?.user?.email}`,
  );
  assert(me.json?.user?.emailVerified === true, "Expected user.emailVerified to be true after confirmation");
  ctx.owner.id = me.json.user.id;
  recorder.step(record, "Confirmed owner identity and emailVerified === true via API");
}

async function createWorkspaceAndInviteMember(ownerPage, inviteePage, recorder, record, ctx) {
  await ownerPage.goto(`${ctx.baseUrl}/onboarding`, { waitUntil: "domcontentloaded" });
  await ownerPage.getByLabel("Workspace name").waitFor({ state: "visible", timeout: 20_000 });
  await recorder.shot(record, ownerPage, "01-onboarding-before");

  await ownerPage.getByLabel("Workspace name").fill(ctx.workspace.name);
  await ownerPage.getByLabel("Workspace address").fill(ctx.workspace.slug);
  await ownerPage.getByRole("button", { name: "Create workspace" }).click();
  await ownerPage.waitForURL(`**/w/${ctx.workspace.slug}/projects/new**`, { timeout: 20_000 });

  const wsRes = await apiFetch(ownerPage, `/workspaces/by-slug/${encodeURIComponent(ctx.workspace.slug)}`);
  assert(wsRes.status === 200, `Expected workspace ${ctx.workspace.slug} to exist (HTTP ${wsRes.status})`);
  ctx.workspace.id = wsRes.json.id;
  recorder.step(record, "Workspace created", { slug: ctx.workspace.slug });

  // Navigate inside the workspace via the sidebar link (real user path; avoids redundant full-page reloads).
  await ownerPage.getByRole("link", { name: "Members" }).click();
  await ownerPage.waitForURL(`**/w/${ctx.workspace.slug}/members`, { timeout: 15_000 });
  await ownerPage.getByRole("button", { name: "Invite people" }).waitFor({ state: "visible", timeout: 20_000 });
  await ownerPage.getByRole("button", { name: "Invite people" }).click();
  const dialog = ownerPage.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: 10_000 });
  await recorder.shot(record, ownerPage, "02-invite-dialog-before");

  await dialog.getByLabel("Email address").fill(ctx.member.email);
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await dialog.getByText("Invitation on its way").waitFor({ state: "visible", timeout: 15_000 });
  await recorder.shot(record, ownerPage, "03-invite-sent");
  await dialog.getByRole("button", { name: "Done" }).click();
  await ownerPage.getByText(ctx.member.email).waitFor({ state: "visible", timeout: 10_000 });
  recorder.step(record, "Invitation visible in pending list");

  const inviteMail = await waitForMailpitLink(
    ctx.mailpitUrl,
    ctx.member.email,
    ctx.baseUrl,
    /https?:\/\/[^\s"'<>]+\/invitations\/accept#token=[0-9a-f]{64}/i,
  );
  recorder.step(record, "Invitation email received in Mailpit", { subject: inviteMail.subject });

  await inviteePage.goto(inviteMail.url, { waitUntil: "domcontentloaded" });
  await inviteePage.getByRole("heading", { name: `Join ${ctx.workspace.name}` }).waitFor({ state: "visible", timeout: 15_000 });
  assert(!inviteePage.url().includes("#token="), "Invitation token was not stripped from the address bar");
  await recorder.shot(record, inviteePage, "04-invite-accept-before");

  await inviteePage.getByRole("link", { name: "Create account" }).click();
  await inviteePage.waitForURL(
    (url) => url.pathname === "/signup" && url.searchParams.get("redirect") === "/invitations/accept",
    { timeout: 10_000 },
  );
  await inviteePage.getByLabel(/Full name or founder handle/i).fill(ctx.member.displayName);
  await inviteePage.getByLabel(/Work email/i).fill(ctx.member.email);
  await inviteePage.getByLabel(/^Password/i).fill(ctx.member.password);
  await inviteePage.getByRole("button", { name: "Create account" }).click();

  await inviteePage.waitForURL("**/invitations/accept", { timeout: 20_000 });
  const joinBtn = inviteePage.getByRole("button", { name: `Join ${ctx.workspace.name}` });
  await joinBtn.waitFor({ state: "visible", timeout: 15_000 });
  await joinBtn.click();
  await inviteePage.waitForURL(`**/w/${ctx.workspace.slug}`, { timeout: 20_000 });
  await recorder.shot(record, inviteePage, "05-invite-accepted-after");

  const membersRes = await apiFetch(ownerPage, `/workspaces/${ctx.workspace.id}/members`);
  assert(membersRes.status === 200, `GET members failed (${membersRes.status})`);
  const items = membersRes.json?.items || [];
  assert(items.length === 2, `Expected 2 active members, found ${items.length}`);
  const ownerRecord = items.find((m) => m.userId === ctx.owner.id);
  assert(Boolean(ownerRecord), "Workspace owner not found in workspace members list");
  assert(ownerRecord.role === "owner", `Expected workspace owner role "owner", got "${ownerRecord.role}"`);
  const memberRecord = items.find((m) => m.email?.toLowerCase() === ctx.member.email.toLowerCase());
  assert(Boolean(memberRecord), "Invited member not found in workspace members list");
  assert(memberRecord.role === "member", `Expected invited member role "member", got "${memberRecord.role}"`);
  ctx.member.id = memberRecord.userId;

  const memberMe = await apiFetch(inviteePage, "/me");
  assert(memberMe.status === 200 && memberMe.json?.user?.emailVerified === true, "Invitee should be verified by invitation token");
  assert(
    memberMe.json?.user?.email?.toLowerCase() === ctx.member.email.toLowerCase(),
    `Expected invitee email ${ctx.member.email}, got ${memberMe.json?.user?.email}`,
  );

  // A plain member must be refused on admin-only workspace operations.
  const memberInvitesRes = await apiFetch(inviteePage, `/workspaces/${ctx.workspace.id}/invitations`);
  assert(
    memberInvitesRes.status === 403 && memberInvitesRes.json?.code === "insufficient_role",
    `Expected invited member to be refused on GET invitations with 403 insufficient_role, got ${memberInvitesRes.status} ${memberInvitesRes.json?.code || ""}`.trim(),
  );
  recorder.step(record, "Verified owner role, member role, invitee identity/verification, and 403 on admin-only invitations list");
}

async function createAndMoveTaskWithConflict(ownerPage, inviteePage, recorder, record, ctx) {
  await ownerPage.getByRole("link", { name: "New project" }).click();
  await ownerPage.waitForURL(`**/w/${ctx.workspace.slug}/projects/new`, { timeout: 15_000 });
  await ownerPage.getByRole("radio", { name: /^Kanban/i }).waitFor({ state: "visible", timeout: 20_000 });
  await ownerPage.getByRole("radio", { name: /^Kanban/i }).click();
  await ownerPage.getByLabel("Project name").fill(ctx.project.name);
  await ownerPage.getByLabel("Project key").fill(ctx.project.key);
  const createProjResPromise = ownerPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/workspaces/${ctx.workspace.id}/projects`) && res.request().method() === "POST",
    { timeout: 20_000 },
  );
  await ownerPage.getByRole("button", { name: "Create project" }).click();
  const createProjRes = await createProjResPromise;
  assert(createProjRes.status() === 201, `Expected HTTP 201 creating project, got ${createProjRes.status()}`);
  const project = await createProjRes.json();
  assert(project?.key === ctx.project.key, `Created project key mismatch: got ${project?.key}`);
  ctx.project.id = project.id;

  await ownerPage.waitForURL(`**/w/${ctx.workspace.slug}/p/${ctx.project.key}`, { timeout: 20_000 });
  await ownerPage.getByRole("region", { name: "Board" }).waitFor({ state: "visible", timeout: 15_000 });
  await recorder.shot(record, ownerPage, "01-board-before");

  const statuses = [...(project.statuses || [])].sort((a, b) => a.position - b.position);
  assert(statuses.length >= 3, `Expected at least 3 Kanban columns, got ${statuses.length}`);
  const firstCol = statuses[0];
  const secondCol = statuses[1];
  const targetCol = statuses[statuses.length - 1];

  const taskTitle = `Verify conflict ${ctx.runId}`;
  const addInput = ownerPage.getByLabel(`Add a task to ${firstCol.name}`);
  await addInput.fill(taskTitle);
  const createIssueResPromise = ownerPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/projects/${project.id}/issues`) && res.request().method() === "POST",
    { timeout: 15_000 },
  );
  await ownerPage.getByRole("button", { name: `Add task to ${firstCol.name}` }).click();
  const createIssueRes = await createIssueResPromise;
  assert(createIssueRes.status() === 201, `Expected HTTP 201 creating task, got ${createIssueRes.status()}`);
  const created = await createIssueRes.json();
  await ownerPage.getByText(taskTitle).waitFor({ state: "visible", timeout: 15_000 });
  const versionAfterCreate = created.version;
  recorder.step(record, "Created task", { key: created.key, version: versionAfterCreate, column: firstCol.name });
  await recorder.shot(record, ownerPage, "02-task-created");

  // Move via UI "Move to…" menu from first column to second column.
  const moveResPromise = ownerPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/issues/${created.id}`) && res.request().method() === "PATCH",
    { timeout: 15_000 },
  );
  const refreshAfterMovePromise = ownerPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/projects/${project.id}/board`) && res.request().method() === "GET",
    { timeout: 15_000 },
  );
  await ownerPage.getByRole("button", { name: `Move to… (${created.key})` }).click();
  await ownerPage.getByRole("menuitemradio", { name: secondCol.name }).click();
  const moveRes = await moveResPromise;
  assert(moveRes.status() === 200, `Expected HTTP 200 moving task, got ${moveRes.status()}`);
  const moved = await moveRes.json();
  assert(moved?.statusId === secondCol.id, `Expected task in ${secondCol.name}, got statusId=${moved?.statusId}`);
  assert(moved.version === versionAfterCreate + 1, `Expected version ${versionAfterCreate + 1}, got ${moved.version}`);
  await refreshAfterMovePromise;
  await recorder.shot(record, ownerPage, "03-task-moved");
  recorder.step(record, "Moved task via UI", { key: created.key, version: moved.version, column: secondCol.name });

  // Teammate (Invitee) moves the same card to targetCol via API, advancing version by 1 while Owner holds stale version.
  const teammatePatch = await apiFetch(inviteePage, `/issues/${created.id}`, {
    method: "PATCH",
    headers: { "If-Match": `"v${moved.version}"` },
    body: { statusId: targetCol.id, afterIssueId: null },
  });
  assert(teammatePatch.status === 200, `Teammate PATCH failed (${teammatePatch.status})`);
  assert(teammatePatch.json?.version === moved.version + 1, `Expected teammate version ${moved.version + 1}, got ${teammatePatch.json?.version}`);
  recorder.step(record, "Teammate updated task to newer version", { version: teammatePatch.json.version, column: targetCol.name });

  // Owner attempts stale move in the UI: expect real HTTP 412 + conflict notice + refreshed board.
  const conflictResponsePromise = ownerPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/issues/${created.id}`) && res.request().method() === "PATCH",
    { timeout: 15_000 },
  );
  await ownerPage.getByRole("button", { name: `Move to… (${created.key})` }).click();
  await ownerPage.getByRole("menuitemradio", { name: firstCol.name }).click();
  const conflictRes = await conflictResponsePromise;
  assert(conflictRes.status() === 412, `Expected HTTP 412 version_mismatch, got ${conflictRes.status()}`);
  const conflictBody = await conflictRes.json().catch(() => null);
  assert(conflictBody?.code === "version_mismatch", `Expected 412 error code "version_mismatch", got "${conflictBody?.code}"`);

  await ownerPage.getByText("Updated by a teammate — the board was refreshed.").waitFor({ state: "visible", timeout: 15_000 });
  const refreshedCardCol = ownerPage.getByRole("group", { name: new RegExp(`^${targetCol.name} column,`, "i") });
  await refreshedCardCol.getByText(created.key).waitFor({ state: "visible", timeout: 10_000 });
  await recorder.shot(record, ownerPage, "04-version-conflict-refreshed");

  const finalBoard = await apiFetch(ownerPage, `/projects/${project.id}/board`);
  const finalIssue = (finalBoard.json?.issues || []).find((i) => i.id === created.id);
  assert(finalIssue?.statusId === targetCol.id, `Expected board to keep teammate's column (${targetCol.name})`);
  assert(finalIssue?.version === moved.version + 1, `Expected version ${moved.version + 1} preserved`);
  recorder.step(record, "Stale UI move returned 412 and refreshed to teammate's newer version");
}

async function createCommunity(ownerPage, ctx) {
  await ownerPage.getByRole("link", { name: "Communities", exact: true }).click();
  await ownerPage.waitForURL(`**/w/${ctx.workspace.slug}/communities`, { timeout: 15_000 });
  await ownerPage.getByRole("link", { name: "Create community" }).first().click();
  await ownerPage.waitForURL(`**/w/${ctx.workspace.slug}/communities/new`, { timeout: 15_000 });
  await ownerPage.getByLabel("Name", { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
  await ownerPage.getByLabel("Name", { exact: true }).fill(ctx.community.name);
  await ownerPage.getByLabel("Address").fill(ctx.community.slug);
  await ownerPage.getByLabel("Tagline").fill("Private verification circle for automated checks.");
  await ownerPage.getByLabel("Description").fill("Disposable private community created by verify-spark.");
  await ownerPage.getByRole("radio", { name: /^Private/i }).check();
  await ownerPage.getByRole("button", { name: "B2B SaaS" }).click();
  const createCommResPromise = ownerPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/workspaces/${ctx.workspace.id}/communities`) && res.request().method() === "POST",
    { timeout: 20_000 },
  );
  await ownerPage.getByRole("button", { name: "Create community" }).click();
  const createCommRes = await createCommResPromise;
  assert(createCommRes.status() === 201, `Expected HTTP 201 creating community, got ${createCommRes.status()}`);
  const detail = await createCommRes.json();
  assert(detail?.visibility === "private", `Expected private community, got ${detail?.visibility}`);
  ctx.community.id = detail.id;
  await ownerPage.waitForURL(`**/communities/${ctx.community.slug}`, { timeout: 20_000 });
}

async function joinPrivateCommunityAndPost(ownerPage, inviteePage, recorder, record, ctx) {
  await createCommunity(ownerPage, ctx);
  await recorder.shot(record, ownerPage, "01-private-community-created");
  recorder.step(record, "Created private community", { slug: ctx.community.slug });

  // Owner seeds a post in the private community so pre-approval access checks are meaningful.
  await ownerPage.getByLabel("Title").fill(ctx.ownerPost.title);
  await ownerPage.getByLabel("Body").fill(ctx.ownerPost.body);
  const ownerPostResPromise = ownerPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/communities/${ctx.community.id}/posts`) && res.request().method() === "POST",
    { timeout: 15_000 },
  );
  await ownerPage.getByRole("button", { name: "Post", exact: true }).click();
  const ownerPostRes = await ownerPostResPromise;
  assert(ownerPostRes.status() === 201, `Expected HTTP 201 creating owner post, got ${ownerPostRes.status()}`);
  const createdOwnerPost = await ownerPostRes.json();
  assert(createdOwnerPost?.author?.id === ctx.owner.id, `Expected owner post author ${ctx.owner.id}, got ${createdOwnerPost?.author?.id}`);
  ctx.ownerPost.id = createdOwnerPost.id;
  await ownerPage.getByRole("link", { name: ctx.ownerPost.title }).waitFor({ state: "visible", timeout: 15_000 });
  recorder.step(record, "Owner published private post before approval", { postId: ctx.ownerPost.id });

  await inviteePage.goto(`${ctx.baseUrl}/communities/${ctx.community.slug}`, { waitUntil: "domcontentloaded" });
  await inviteePage.getByRole("link", { name: "Request access" }).waitFor({ state: "visible", timeout: 20_000 });
  assert((await inviteePage.getByText(ctx.ownerPost.title).count()) === 0, "Non-member must not see private post title before approval");
  const preRequestFeed = await apiFetch(inviteePage, `/communities/${ctx.community.id}/posts`);
  assert(
    preRequestFeed.status === 403 && preRequestFeed.json?.code === "members_only",
    `Expected non-member feed read to return 403 members_only, got ${preRequestFeed.status} ${preRequestFeed.json?.code || ""}`.trim(),
  );
  const preRequestPost = await apiFetch(inviteePage, `/posts/${ctx.ownerPost.id}`);
  assert(
    preRequestPost.status === 404 && preRequestPost.json?.code === "post_not_found",
    `Expected non-member post read to return 404 post_not_found, got ${preRequestPost.status} ${preRequestPost.json?.code || ""}`.trim(),
  );
  await recorder.shot(record, inviteePage, "02-request-access-before");
  recorder.step(record, "Confirmed non-member cannot read private post before requesting access");

  await inviteePage.getByRole("link", { name: "Request access" }).click();
  await inviteePage.waitForURL(`**/communities/${ctx.community.slug}/request`, { timeout: 10_000 });
  await inviteePage.getByLabel(/Message to the owners/i).fill(`Requesting access for ${ctx.runId}`);
  await inviteePage.getByRole("button", { name: "Send request" }).click();
  await inviteePage.waitForURL(`**/communities/${ctx.community.slug}/request/sent`, { timeout: 15_000 });
  await recorder.shot(record, inviteePage, "03-request-sent");

  // Pending request must not grant early read access.
  const pendingFeed = await apiFetch(inviteePage, `/communities/${ctx.community.id}/posts`);
  assert(
    pendingFeed.status === 403 && pendingFeed.json?.code === "members_only",
    `Expected pending requester feed read to return 403 members_only, got ${pendingFeed.status} ${pendingFeed.json?.code || ""}`.trim(),
  );
  const pendingPost = await apiFetch(inviteePage, `/posts/${ctx.ownerPost.id}`);
  assert(
    pendingPost.status === 404 && pendingPost.json?.code === "post_not_found",
    `Expected pending requester post read to return 404 post_not_found, got ${pendingPost.status} ${pendingPost.json?.code || ""}`.trim(),
  );
  recorder.step(record, "Invitee sent membership request and remains blocked before approval");

  await ownerPage.getByRole("link", { name: "Manage" }).click();
  await ownerPage.waitForURL(`**/communities/${ctx.community.slug}/manage`, { timeout: 15_000 });
  const approveBtn = ownerPage.getByRole("button", { name: `Approve ${ctx.member.displayName}` });
  await approveBtn.waitFor({ state: "visible", timeout: 15_000 });
  await approveBtn.click();
  await ownerPage.getByText(`${ctx.member.displayName} is now a member.`).waitFor({ state: "visible", timeout: 15_000 });
  await recorder.shot(record, ownerPage, "04-request-approved");
  recorder.step(record, "Owner approved membership request");

  await inviteePage.goto(`${ctx.baseUrl}/communities/${ctx.community.slug}`, { waitUntil: "domcontentloaded" });
  await inviteePage.getByText("You're a member").waitFor({ state: "visible", timeout: 15_000 });
  await inviteePage.getByRole("link", { name: ctx.ownerPost.title }).waitFor({ state: "visible", timeout: 15_000 });
  const approvedPost = await apiFetch(inviteePage, `/posts/${ctx.ownerPost.id}`);
  assert(approvedPost.status === 200 && approvedPost.json?.id === ctx.ownerPost.id, `Expected approved member to read owner post (200), got ${approvedPost.status}`);
  const approvedFeed = await apiFetch(inviteePage, `/communities/${ctx.community.id}/posts`);
  assert(
    approvedFeed.status === 200 && (approvedFeed.json?.items || []).some((p) => p.id === ctx.ownerPost.id),
    `Expected approved member feed to return 200 containing owner post ${ctx.ownerPost.id}`,
  );
  recorder.step(record, "Confirmed approved member can read owner's private post in UI and API");

  await inviteePage.getByLabel("Title").fill(ctx.post.title);
  await inviteePage.getByLabel("Body").fill(ctx.post.body);
  const createPostResPromise = inviteePage.waitForResponse(
    (res) => res.url().includes(`/api/v1/communities/${ctx.community.id}/posts`) && res.request().method() === "POST",
    { timeout: 15_000 },
  );
  await inviteePage.getByRole("button", { name: "Post", exact: true }).click();
  const createPostRes = await createPostResPromise;
  assert(createPostRes.status() === 201, `Expected HTTP 201 creating post, got ${createPostRes.status()}`);
  const createdPost = await createPostRes.json();
  assert(createdPost?.author?.id === ctx.member.id, `Expected post author ${ctx.member.id}, got ${createdPost?.author?.id}`);
  assert(createdPost?.communityId === ctx.community.id, `Expected post communityId ${ctx.community.id}, got ${createdPost?.communityId}`);
  ctx.post.id = createdPost.id;

  await inviteePage.getByRole("link", { name: ctx.post.title }).waitFor({ state: "visible", timeout: 15_000 });
  await recorder.shot(record, inviteePage, "05-post-published");

  const feedRes = await apiFetch(inviteePage, `/communities/${ctx.community.id}/posts`);
  assert(feedRes.status === 200, `GET posts failed (${feedRes.status})`);
  const found = (feedRes.json?.items || []).find((p) => p.id === ctx.post.id);
  assert(Boolean(found), "Published post not found in community feed API");
  recorder.step(record, "Published post verified in UI and API", { postId: ctx.post.id });
}

async function reportDecideAndAudit(ownerPage, inviteePage, staffPage, recorder, record, ctx, opts) {
  await ownerPage.getByRole("link", { name: "View community" }).click();
  await ownerPage.waitForURL(`**/communities/${ctx.community.slug}`, { timeout: 15_000 });
  await ownerPage.getByRole("button", { name: `More actions for ${ctx.post.title}` }).waitFor({ state: "visible", timeout: 20_000 });
  await ownerPage.getByRole("button", { name: `More actions for ${ctx.post.title}` }).click();
  await ownerPage.getByRole("menuitem", { name: "Report" }).click();
  const reportDialog = ownerPage.getByRole("dialog");
  await reportDialog.waitFor({ state: "visible", timeout: 10_000 });
  await recorder.shot(record, ownerPage, "01-report-dialog-before");

  await reportDialog.getByRole("radio", { name: /^Spam/i }).check();
  await reportDialog.getByLabel(/Details/i).fill(`Automated report check ${ctx.runId}`);
  const reportResPromise = ownerPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/posts/${ctx.post.id}/reports`) && res.request().method() === "POST",
    { timeout: 15_000 },
  );
  await reportDialog.getByRole("button", { name: "Send" }).click();
  const reportRes = await reportResPromise;
  assert(reportRes.status() === 201, `Expected HTTP 201 creating report, got ${reportRes.status()}`);
  const reportJson = await reportRes.json();
  const reportId = reportJson?.report?.id;
  assert(Boolean(reportId), "Missing report.id from report creation response");

  await reportDialog.getByText("Thanks — moderators will review this.").waitFor({ state: "visible", timeout: 10_000 });
  await recorder.shot(record, ownerPage, "02-report-sent");
  await reportDialog.getByRole("button", { name: "Close" }).click();
  recorder.step(record, "Report submitted by non-author", { reportId });

  // Sign in as seeded staff member straight to /admin/reports so the overview's parallel charts do not trigger the 120/min IP cap.
  await staffPage.goto(`${ctx.baseUrl}/login?redirect=%2Fadmin%2Freports`, { waitUntil: "domcontentloaded" });
  await staffPage.getByLabel(/Work email/i).waitFor({ state: "visible", timeout: 20_000 });
  await staffPage.getByLabel(/Work email/i).fill(opts.staffEmail);
  await staffPage.getByLabel(/^Password/i).fill(opts.staffPassword);
  await staffPage.getByRole("button", { name: "Sign in" }).click();
  await staffPage.waitForURL("**/admin/reports**", { timeout: 20_000 });

  const reportButton = staffPage.locator(`#report-${reportId}`);
  for (let pageTry = 0; pageTry < 5; pageTry += 1) {
    if ((await reportButton.count()) > 0) break;
    const loadMore = staffPage.getByRole("button", { name: /Load more/i });
    if ((await loadMore.count()) === 0) break;
    await loadMore.click();
    await staffPage.waitForTimeout(800);
  }
  await reportButton.waitFor({ state: "visible", timeout: 15_000 });
  await reportButton.click();
  await recorder.shot(record, staffPage, "03-staff-report-selected");

  const reasonText = `Verified moderation check ${ctx.runId}`;
  await staffPage.getByRole("button", { name: /Hide content/i }).first().click();
  const reasonDialog = staffPage.getByRole("dialog");
  await reasonDialog.waitFor({ state: "visible", timeout: 10_000 });
  await reasonDialog.locator("textarea").fill(reasonText);

  const actionResPromise = staffPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/admin/reports/${reportId}/actions`) && res.request().method() === "POST",
    { timeout: 15_000 },
  );
  await reasonDialog.getByRole("button", { name: "Hide content" }).click();
  const actionRes = await actionResPromise;
  assert(actionRes.status() === 200, `Expected HTTP 200 resolving report, got ${actionRes.status()}`);
  await staffPage.getByText("Content hidden and its open reports resolved.").waitFor({ state: "visible", timeout: 15_000 });
  await recorder.shot(record, staffPage, "04-staff-report-hidden");
  recorder.step(record, "Staff hid reported content with reason");

  // Confirm hidden post is no longer visible to the member author, while the owner's post stays visible.
  const authorPostCheck = await apiFetch(inviteePage, `/posts/${ctx.post.id}`);
  assert(authorPostCheck.status === 404, `Expected hidden post to answer 404 to non-moderator author, got ${authorPostCheck.status}`);
  const authorFeedCheck = await apiFetch(inviteePage, `/communities/${ctx.community.id}/posts`);
  assert(authorFeedCheck.status === 200, `Expected author feed read to return 200, got ${authorFeedCheck.status}`);
  const feedIds = (authorFeedCheck.json?.items || []).map((p) => p.id);
  assert(!feedIds.includes(ctx.post.id), "Hidden post must not appear in the community feed for non-moderator author");
  assert(feedIds.includes(ctx.ownerPost.id), "Unreported owner post must remain visible in the community feed");

  // Confirm audit log entry via sidebar navigation (real user path; avoids full reload).
  await staffPage.getByRole("link", { name: "Audit log" }).click();
  await staffPage.waitForURL("**/admin/audit**", { timeout: 15_000 });
  await staffPage.getByText(reasonText).waitFor({ state: "visible", timeout: 15_000 });
  await recorder.shot(record, staffPage, "05-audit-log-entry");

  const staffMe = await apiFetch(staffPage, "/me");
  assert(staffMe.status === 200 && Boolean(staffMe.json?.user?.id), `GET /api/v1/me as staff failed (${staffMe.status})`);
  const auditRes = await apiFetch(staffPage, `/admin/audit-logs?targetId=${encodeURIComponent(reportId)}`);
  assert(auditRes.status === 200, `GET audit-logs failed (${auditRes.status})`);
  const match = (auditRes.json?.items || []).find((entry) => entry.reason === reasonText);
  assert(Boolean(match), "Audit log entry with exact moderation reason was not found via API");
  assert(match.target?.id === reportId, `Expected audit target.id ${reportId}, got ${match.target?.id}`);
  assert(match.action === "report.hide", `Expected audit action "report.hide", got "${match.action}"`);
  assert(match.actor?.id === staffMe.json.user.id, `Expected audit actor.id ${staffMe.json.user.id}, got ${match.actor?.id}`);
  recorder.step(record, "Audit log entry confirmed in UI and API", { auditId: match.id, action: match.action, actorId: match.actor.id });
}

export async function runJourneys({ browser, config, opts, recorder, runId }) {
  // Keep date, seconds, and random hex suffix so back-to-back runs in the same minute never collide.
  const shortRun = runId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(2, 20);
  const ctx = {
    runId: shortRun,
    baseUrl: config.webBaseUrl,
    mailpitUrl: config.mailpitUrl,
    owner: {
      id: null,
      displayName: "Verify Owner",
      email: `verify-${shortRun}-owner@spark.test`,
      password: randomPassword(),
    },
    member: {
      id: null,
      displayName: "Verify Member",
      email: `verify-${shortRun}-member@spark.test`,
      password: randomPassword(),
    },
    workspace: {
      id: null,
      name: `verify-${shortRun}`,
      slug: `verify-${shortRun}`,
    },
    project: {
      id: null,
      name: `Verify Board ${shortRun}`,
      key: "VB",
    },
    community: {
      id: null,
      name: `Verify Circle ${shortRun}`,
      slug: `verify-${shortRun}-circle`,
    },
    ownerPost: {
      id: null,
      title: `Verify owner post ${shortRun}`,
      body: `Private post published by owner before approval in run ${shortRun}.`,
    },
    post: {
      id: null,
      title: `Verify post ${shortRun}`,
      body: `Published during automated verification run ${shortRun}.`,
    },
  };

  const want = (id) => opts.journey === "all" || opts.journey === id;
  const needInvite = want("2") || want("3") || want("4") || want("5");
  const needTask = want("3");
  const needCommunityPost = want("4") || want("5");
  const needReport = want("5");

  const ownerContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const inviteeContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const staffContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ownerPage = await ownerContext.newPage();
  const inviteePage = await inviteeContext.newPage();
  const staffPage = await staffContext.newPage();

  const runOne = async (id, name, stories, fn, pages) => {
    const record = recorder.startJourney(id, name, stories);
    const detach = pages.map(([actor, p]) => recorder.attachPage(record, p, actor));
    try {
      await fn(record);
      await recorder.flushPending();
      recorder.finishJourney(record, "pass");
    } catch (error) {
      for (const [actor, p] of pages) {
        await recorder.shot(record, p, `fail-${actor}`).catch(() => undefined);
      }
      await recorder.flushPending();
      recorder.finishJourney(record, "fail", error);
      throw error;
    } finally {
      for (const off of detach) off();
    }
  };

  try {
    await runOne(
      "j1",
      "Sign up, verify email via Mailpit, reach app",
      ["US-A4", "US-A6"],
      (rec) => signUpAndVerifyOwner(ownerPage, recorder, rec, ctx),
      [["owner", ownerPage]],
    );

    if (needInvite) {
      await runOne(
        "j2",
        "Invite member and accept as another person",
        ["US-E2", "US-E3"],
        (rec) => createWorkspaceAndInviteMember(ownerPage, inviteePage, recorder, rec, ctx),
        [["owner", ownerPage], ["invitee", inviteePage]],
      );
    }

    if (needTask) {
      await runOne(
        "j3",
        "Create and move task, hit teammate version conflict",
        ["US-E4", "US-E5"],
        (rec) => createAndMoveTaskWithConflict(ownerPage, inviteePage, recorder, rec, ctx),
        [["owner", ownerPage], ["invitee", inviteePage]],
      );
    }

    if (needCommunityPost) {
      await runOne(
        "j4",
        "Request private community access, approve, publish post",
        ["US-C1", "US-C2", "US-D2"],
        (rec) => joinPrivateCommunityAndPost(ownerPage, inviteePage, recorder, rec, ctx),
        [["owner", ownerPage], ["invitee", inviteePage]],
      );
    }

    if (needReport) {
      await runOne(
        "j5",
        "Report post, decide as staff, confirm audit log",
        ["US-G1", "US-G2", "US-G3"],
        (rec) => reportDecideAndAudit(ownerPage, inviteePage, staffPage, recorder, rec, ctx, opts),
        [["owner", ownerPage], ["invitee", inviteePage], ["staff", staffPage]],
      );
    }
  } finally {
    await Promise.allSettled([ownerContext.close(), inviteeContext.close(), staffContext.close()]);
  }
}
