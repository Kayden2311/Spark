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
      const rawRem = res.headers.get("x-ratelimit-remaining");
      const rawReset = res.headers.get("x-ratelimit-reset");
      return {
        status: res.status,
        etag: res.headers.get("etag"),
        rateRemaining: rawRem !== null ? Number(rawRem) : null,
        rateReset: rawReset !== null ? Number(rawReset) : null,
        json,
      };
    },
    { reqPath: path, method: init.method || "GET", body: init.body, headers: init.headers || {} },
  );
}

async function waitForControlReady(locator, { requireEnabled = true, timeoutMs = 20_000, label = "form control" } = {}) {
  const deadline = Date.now() + timeoutMs;
  const remaining = () => {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error(`Timed out waiting for ${label} to become ready`);
    return left;
  };
  await locator.waitFor({ state: "visible", timeout: remaining() });
  const handle = await locator.elementHandle({ timeout: remaining() });
  assert(Boolean(handle), `Could not acquire DOM handle for ${label}`);
  try {
    await locator.page().waitForFunction(
      ([el, mustBeEnabled]) => {
        if (!el.isConnected) return false;
        const hydrated = Object.keys(el).some((key) => key.startsWith("__reactProps$") || key.startsWith("__reactFiber$"));
        if (!hydrated) return false;
        if (!mustBeEnabled) return true;
        return !el.disabled && el.getAttribute("aria-disabled") !== "true";
      },
      [handle, requireEnabled],
      { timeout: remaining() },
    );
  } finally {
    await handle.dispose();
  }
}

async function waitForFormReady({ fields = [], radios = [], buttons = [], submitButton, waitForSubmitEnabled = true, timeoutMs = 20_000 }) {
  const deadline = Date.now() + timeoutMs;
  const remaining = () => {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error("Timed out waiting for form to become ready");
    return left;
  };
  for (const field of fields) {
    await waitForControlReady(field.locator, { requireEnabled: true, timeoutMs: remaining(), label: field.label });
  }
  for (const radio of radios) {
    await waitForControlReady(radio.locator, { requireEnabled: true, timeoutMs: remaining(), label: radio.label });
  }
  for (const button of buttons) {
    await waitForControlReady(button.locator, { requireEnabled: true, timeoutMs: remaining(), label: button.label });
  }
  if (submitButton) {
    await waitForControlReady(submitButton.locator, {
      requireEnabled: waitForSubmitEnabled,
      timeoutMs: remaining(),
      label: submitButton.label,
    });
  }
}

async function fillAndVerify({ fields = [], radios = [] }) {
  for (const field of fields) {
    await field.locator.fill(field.value);
  }
  for (const radio of radios) {
    await radio.locator.check();
  }
}

async function verifyFormValues({ fields = [], radios = [], submitButton }) {
  for (const field of fields) {
    const actual = await field.locator.inputValue();
    if (actual !== field.value) {
      throw new Error(
        field.secret
          ? `Form field "${field.label}" did not retain its value before submit (value redacted)`
          : `Form field "${field.label}" did not retain its value before submit (expected "${field.value}", got "${actual}")`,
      );
    }
  }
  for (const radio of radios) {
    assert(await radio.locator.isChecked(), `Form radio "${radio.label}" was not checked before submit`);
  }
  if (submitButton) {
    assert(await submitButton.locator.isEnabled(), `Submit button "${submitButton.label}" was disabled before submit`);
  }
}

async function submitVerifiedForm({ fields = [], radios = [], extraActions, submitButton }) {
  await fillAndVerify({ fields, radios });
  if (extraActions) await extraActions();
  await verifyFormValues({ fields, radios, submitButton });
  await submitButton.locator.click();
}

async function signUpAndVerifyUser(page, recorder, record, ctx, user, { shoot = false } = {}) {
  await page.goto(`${ctx.baseUrl}/signup`, { waitUntil: "load" });
  const signupFields = [
    { label: "Full name or founder handle", locator: page.getByLabel(/Full name or founder handle/i), value: user.displayName },
    { label: "Work email", locator: page.getByLabel(/Work email/i), value: user.email },
    { label: "Password", locator: page.getByLabel(/^Password/i), value: user.password, secret: true },
  ];
  const signupSubmit = { label: "Create account", locator: page.getByRole("button", { name: "Create account" }) };
  await waitForFormReady({ fields: signupFields, submitButton: signupSubmit, waitForSubmitEnabled: true, timeoutMs: 20_000 });
  if (shoot) await recorder.shot(record, page, "01-signup-before");

  await submitVerifiedForm({ fields: signupFields, submitButton: signupSubmit });

  await page.waitForURL("**/verify-email", { timeout: 20_000 });
  await page.getByRole("heading", { name: "Check your inbox" }).waitFor({ state: "visible", timeout: 10_000 });
  if (shoot) await recorder.shot(record, page, "02-verify-pending");
  recorder.step(record, `Signed up ${user.displayName} and reached /verify-email`);

  const mail = await waitForMailpitLink(
    ctx.mailpitUrl,
    user.email,
    ctx.baseUrl,
    /https?:\/\/[^\s"'<>]+\/verify-email#token=[0-9a-f]{64}/i,
  );
  recorder.step(record, "Verification email received in Mailpit", { subject: mail.subject });

  // A real email link opens a fresh document load; calling goto on the same path with only a #hash change does not remount React.
  await page.goto("about:blank");
  await page.goto(mail.url, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Email confirmed" }).waitFor({ state: "visible", timeout: 15_000 });
  assert(!page.url().includes("#token="), "Verification token was not stripped from the address bar");
  if (shoot) await recorder.shot(record, page, "03-email-confirmed");

  await page.getByRole("link", { name: "Continue" }).click();
  await page.waitForURL("**/workspace", { timeout: 15_000 });
  if (shoot) await recorder.shot(record, page, "04-workspace-reached");

  const me = await apiFetch(page, "/me");
  assert(me.status === 200, `GET /api/v1/me failed with HTTP ${me.status}`);
  assert(
    me.json?.user?.email?.toLowerCase() === user.email.toLowerCase(),
    `Expected signed-in user email ${user.email}, got ${me.json?.user?.email}`,
  );
  assert(me.json?.user?.emailVerified === true, "Expected user.emailVerified to be true after confirmation");
  user.id = me.json.user.id;
  recorder.step(record, `Confirmed ${user.displayName} identity and emailVerified === true via API`);
}

async function ensureOutsiderSignedUp(outsiderPage, recorder, record, ctx) {
  if (ctx.outsider.id) return;
  await signUpAndVerifyUser(outsiderPage, recorder, record, ctx, ctx.outsider);
}

async function signUpAndVerifyOwner(page, recorder, record, ctx) {
  await signUpAndVerifyUser(page, recorder, record, ctx, ctx.owner, { shoot: true });
}

async function createWorkspaceAndInviteMember(ownerPage, inviteePage, recorder, record, ctx) {
  await ownerPage.goto(`${ctx.baseUrl}/onboarding`, { waitUntil: "load" });
  const wsFields = [
    { label: "Workspace name", locator: ownerPage.getByLabel("Workspace name"), value: ctx.workspace.name },
    { label: "Workspace address", locator: ownerPage.getByLabel("Workspace address"), value: ctx.workspace.slug },
  ];
  const wsSubmit = { label: "Create workspace", locator: ownerPage.getByRole("button", { name: "Create workspace" }) };
  await waitForFormReady({ fields: wsFields, submitButton: wsSubmit, waitForSubmitEnabled: true, timeoutMs: 20_000 });
  await recorder.shot(record, ownerPage, "01-onboarding-before");

  await submitVerifiedForm({ fields: wsFields, submitButton: wsSubmit });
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
  const inviteFields = [
    { label: "Email address", locator: dialog.getByLabel("Email address"), value: ctx.member.email },
  ];
  const inviteSubmit = { label: "Send invitation", locator: dialog.getByRole("button", { name: "Send invitation" }) };
  await waitForFormReady({ fields: inviteFields, submitButton: inviteSubmit, waitForSubmitEnabled: true, timeoutMs: 10_000 });
  await recorder.shot(record, ownerPage, "02-invite-dialog-before");

  await submitVerifiedForm({ fields: inviteFields, submitButton: inviteSubmit });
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
  const memberSignupFields = [
    { label: "Full name or founder handle", locator: inviteePage.getByLabel(/Full name or founder handle/i), value: ctx.member.displayName },
    { label: "Work email", locator: inviteePage.getByLabel(/Work email/i), value: ctx.member.email },
    { label: "Password", locator: inviteePage.getByLabel(/^Password/i), value: ctx.member.password, secret: true },
  ];
  const memberSignupSubmit = { label: "Create account", locator: inviteePage.getByRole("button", { name: "Create account" }) };
  await waitForFormReady({ fields: memberSignupFields, submitButton: memberSignupSubmit, waitForSubmitEnabled: true, timeoutMs: 20_000 });
  await submitVerifiedForm({ fields: memberSignupFields, submitButton: memberSignupSubmit });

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

async function createAndMoveTaskWithConflict(ownerPage, inviteePage, outsiderPage, recorder, record, ctx) {
  await ensureOutsiderSignedUp(outsiderPage, recorder, record, ctx);

  await ownerPage.getByRole("link", { name: "New project" }).click();
  await ownerPage.waitForURL(`**/w/${ctx.workspace.slug}/projects/new`, { timeout: 15_000 });
  const kanbanRadio = { label: "Kanban", locator: ownerPage.getByRole("radio", { name: /^Kanban/i }) };
  await waitForControlReady(kanbanRadio.locator, { requireEnabled: true, timeoutMs: 20_000, label: kanbanRadio.label });
  await kanbanRadio.locator.click();
  const projectFields = [
    { label: "Project name", locator: ownerPage.getByLabel("Project name"), value: ctx.project.name },
    { label: "Project key", locator: ownerPage.getByLabel("Project key"), value: ctx.project.key },
  ];
  const projectSubmit = { label: "Create project", locator: ownerPage.getByRole("button", { name: "Create project" }) };
  await waitForFormReady({ fields: projectFields, radios: [kanbanRadio], submitButton: projectSubmit, waitForSubmitEnabled: true, timeoutMs: 20_000 });
  const createProjResPromise = ownerPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/workspaces/${ctx.workspace.id}/projects`) && res.request().method() === "POST",
    { timeout: 20_000 },
  );
  await submitVerifiedForm({ fields: projectFields, radios: [kanbanRadio], submitButton: projectSubmit });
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
  const addFields = [
    { label: `Add a task to ${firstCol.name}`, locator: ownerPage.getByLabel(`Add a task to ${firstCol.name}`), value: taskTitle },
  ];
  const addSubmit = { label: `Add task to ${firstCol.name}`, locator: ownerPage.getByRole("button", { name: `Add task to ${firstCol.name}` }) };
  await waitForFormReady({ fields: addFields, submitButton: addSubmit, waitForSubmitEnabled: false, timeoutMs: 15_000 });
  const createIssueResPromise = ownerPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/projects/${project.id}/issues`) && res.request().method() === "POST",
    { timeout: 15_000 },
  );
  await submitVerifiedForm({ fields: addFields, submitButton: addSubmit });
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

  // An outsider outside this workspace must get 404 on both reading and editing the task (WSP-5).
  const outsiderRead = await apiFetch(outsiderPage, `/issues/${created.id}`);
  assert(
    outsiderRead.status === 404 && outsiderRead.json?.code === "issue_not_found",
    `Expected outsider GET /issues/${created.id} to return 404 issue_not_found, got ${outsiderRead.status} ${outsiderRead.json?.code || ""}`.trim(),
  );
  const outsiderPatch = await apiFetch(outsiderPage, `/issues/${created.id}`, {
    method: "PATCH",
    headers: { "If-Match": `"v${moved.version}"` },
    body: { statusId: targetCol.id, afterIssueId: null },
  });
  assert(
    outsiderPatch.status === 404 && outsiderPatch.json?.code === "issue_not_found",
    `Expected outsider PATCH /issues/${created.id} to return 404 issue_not_found, got ${outsiderPatch.status} ${outsiderPatch.json?.code || ""}`.trim(),
  );
  recorder.step(record, "Confirmed outsider outside workspace received 404 on task read and edit (WSP-5)");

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
  const communityFields = [
    { label: "Name", locator: ownerPage.getByLabel("Name", { exact: true }), value: ctx.community.name },
    { label: "Address", locator: ownerPage.getByLabel("Address"), value: ctx.community.slug },
    { label: "Tagline", locator: ownerPage.getByLabel("Tagline"), value: "Private verification circle for automated checks." },
    { label: "Description", locator: ownerPage.getByLabel("Description"), value: "Disposable private community created by verify-spark." },
  ];
  const privateRadio = { label: "Private", locator: ownerPage.getByRole("radio", { name: /^Private/i }) };
  const topicButton = { label: "B2B SaaS", locator: ownerPage.getByRole("button", { name: "B2B SaaS" }) };
  const communitySubmit = { label: "Create community", locator: ownerPage.getByRole("button", { name: "Create community" }) };
  await waitForFormReady({
    fields: communityFields,
    radios: [privateRadio],
    buttons: [topicButton],
    submitButton: communitySubmit,
    waitForSubmitEnabled: true,
    timeoutMs: 20_000,
  });
  const createCommResPromise = ownerPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/workspaces/${ctx.workspace.id}/communities`) && res.request().method() === "POST",
    { timeout: 20_000 },
  );
  await submitVerifiedForm({
    fields: communityFields,
    radios: [privateRadio],
    extraActions: () => topicButton.locator.click(),
    submitButton: communitySubmit,
  });
  const createCommRes = await createCommResPromise;
  assert(createCommRes.status() === 201, `Expected HTTP 201 creating community, got ${createCommRes.status()}`);
  const detail = await createCommRes.json();
  assert(detail?.visibility === "private", `Expected private community, got ${detail?.visibility}`);
  ctx.community.id = detail.id;
  await ownerPage.waitForURL(`**/communities/${ctx.community.slug}`, { timeout: 20_000 });
}

async function joinPrivateCommunityAndPost(ownerPage, outsiderPage, recorder, record, ctx) {
  await ensureOutsiderSignedUp(outsiderPage, recorder, record, ctx);

  // Confirm the requester does not belong to the host workspace.
  const wsMembers = await apiFetch(ownerPage, `/workspaces/${ctx.workspace.id}/members`);
  assert(wsMembers.status === 200, `GET workspace members failed (${wsMembers.status})`);
  assert(
    !(wsMembers.json?.items || []).some((m) => m.userId === ctx.outsider.id),
    "Community requester must not belong to the host workspace",
  );
  recorder.step(record, "Confirmed requester is not a member of the host workspace");

  await createCommunity(ownerPage, ctx);
  await recorder.shot(record, ownerPage, "01-private-community-created");
  recorder.step(record, "Created private community", { slug: ctx.community.slug });

  // Owner seeds a post in the private community so pre-approval access checks are meaningful.
  const ownerPostFields = [
    { label: "Title", locator: ownerPage.getByLabel("Title"), value: ctx.ownerPost.title },
    { label: "Body", locator: ownerPage.getByLabel("Body"), value: ctx.ownerPost.body },
  ];
  const ownerPostSubmit = { label: "Post", locator: ownerPage.getByRole("button", { name: "Post", exact: true }) };
  await waitForFormReady({ fields: ownerPostFields, submitButton: ownerPostSubmit, waitForSubmitEnabled: false, timeoutMs: 15_000 });
  const ownerPostResPromise = ownerPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/communities/${ctx.community.id}/posts`) && res.request().method() === "POST",
    { timeout: 15_000 },
  );
  await submitVerifiedForm({ fields: ownerPostFields, submitButton: ownerPostSubmit });
  const ownerPostRes = await ownerPostResPromise;
  assert(ownerPostRes.status() === 201, `Expected HTTP 201 creating owner post, got ${ownerPostRes.status()}`);
  const createdOwnerPost = await ownerPostRes.json();
  assert(createdOwnerPost?.author?.id === ctx.owner.id, `Expected owner post author ${ctx.owner.id}, got ${createdOwnerPost?.author?.id}`);
  ctx.ownerPost.id = createdOwnerPost.id;
  await ownerPage.getByRole("link", { name: ctx.ownerPost.title }).waitFor({ state: "visible", timeout: 15_000 });
  recorder.step(record, "Owner published private post before approval", { postId: ctx.ownerPost.id });

  await outsiderPage.goto(`${ctx.baseUrl}/communities/${ctx.community.slug}`, { waitUntil: "load" });
  await outsiderPage.getByRole("link", { name: "Request access" }).waitFor({ state: "visible", timeout: 20_000 });
  assert((await outsiderPage.getByText(ctx.ownerPost.title).count()) === 0, "Non-member must not see private post title before approval");
  const preRequestFeed = await apiFetch(outsiderPage, `/communities/${ctx.community.id}/posts`);
  assert(
    preRequestFeed.status === 403 && preRequestFeed.json?.code === "members_only",
    `Expected non-member feed read to return 403 members_only, got ${preRequestFeed.status} ${preRequestFeed.json?.code || ""}`.trim(),
  );
  const preRequestPost = await apiFetch(outsiderPage, `/posts/${ctx.ownerPost.id}`);
  assert(
    preRequestPost.status === 404 && preRequestPost.json?.code === "post_not_found",
    `Expected non-member post read to return 404 post_not_found, got ${preRequestPost.status} ${preRequestPost.json?.code || ""}`.trim(),
  );
  await recorder.shot(record, outsiderPage, "02-request-access-before");
  recorder.step(record, "Confirmed non-member cannot read private post before requesting access");

  await outsiderPage.getByRole("link", { name: "Request access" }).click();
  await outsiderPage.waitForURL(`**/communities/${ctx.community.slug}/request`, { timeout: 10_000 });
  const requestFields = [
    { label: "Message to the owners", locator: outsiderPage.getByLabel(/Message to the owners/i), value: `Requesting access for ${ctx.runId}` },
  ];
  const requestSubmit = { label: "Send request", locator: outsiderPage.getByRole("button", { name: "Send request" }) };
  await waitForFormReady({ fields: requestFields, submitButton: requestSubmit, waitForSubmitEnabled: true, timeoutMs: 15_000 });
  await submitVerifiedForm({ fields: requestFields, submitButton: requestSubmit });
  await outsiderPage.waitForURL(`**/communities/${ctx.community.slug}/request/sent`, { timeout: 15_000 });
  await recorder.shot(record, outsiderPage, "03-request-sent");

  // Pending request must not grant early read access.
  const pendingFeed = await apiFetch(outsiderPage, `/communities/${ctx.community.id}/posts`);
  assert(
    pendingFeed.status === 403 && pendingFeed.json?.code === "members_only",
    `Expected pending requester feed read to return 403 members_only, got ${pendingFeed.status} ${pendingFeed.json?.code || ""}`.trim(),
  );
  const pendingPost = await apiFetch(outsiderPage, `/posts/${ctx.ownerPost.id}`);
  assert(
    pendingPost.status === 404 && pendingPost.json?.code === "post_not_found",
    `Expected pending requester post read to return 404 post_not_found, got ${pendingPost.status} ${pendingPost.json?.code || ""}`.trim(),
  );
  recorder.step(record, "Outsider sent membership request and remains blocked before approval");

  await ownerPage.getByRole("link", { name: "Manage" }).click();
  await ownerPage.waitForURL(`**/communities/${ctx.community.slug}/manage`, { timeout: 15_000 });
  const approveBtn = ownerPage.getByRole("button", { name: `Approve ${ctx.outsider.displayName}` });
  await approveBtn.waitFor({ state: "visible", timeout: 15_000 });
  await approveBtn.click();
  await ownerPage.getByText(`${ctx.outsider.displayName} is now a member.`).waitFor({ state: "visible", timeout: 15_000 });
  await recorder.shot(record, ownerPage, "04-request-approved");
  recorder.step(record, "Owner approved membership request");

  // Confirm the approved outsider holds the plain "member" role in the community.
  const commMembers = await apiFetch(ownerPage, `/communities/${ctx.community.id}/members`);
  assert(commMembers.status === 200, `GET community members failed (${commMembers.status})`);
  const approvedEntry = (commMembers.json?.items || []).find((m) => m.userId === ctx.outsider.id);
  assert(Boolean(approvedEntry), "Approved outsider not found in community members list");
  assert(approvedEntry.role === "member", `Expected approved community member role "member", got "${approvedEntry.role}"`);
  recorder.step(record, "Confirmed approved outsider has role \"member\" in community");

  await outsiderPage.goto(`${ctx.baseUrl}/communities/${ctx.community.slug}`, { waitUntil: "load" });
  await outsiderPage.getByText("You're a member").waitFor({ state: "visible", timeout: 15_000 });
  await outsiderPage.getByRole("link", { name: ctx.ownerPost.title }).waitFor({ state: "visible", timeout: 15_000 });
  const approvedPost = await apiFetch(outsiderPage, `/posts/${ctx.ownerPost.id}`);
  assert(approvedPost.status === 200 && approvedPost.json?.id === ctx.ownerPost.id, `Expected approved member to read owner post (200), got ${approvedPost.status}`);
  const approvedFeed = await apiFetch(outsiderPage, `/communities/${ctx.community.id}/posts`);
  assert(
    approvedFeed.status === 200 && (approvedFeed.json?.items || []).some((p) => p.id === ctx.ownerPost.id),
    `Expected approved member feed to return 200 containing owner post ${ctx.ownerPost.id}`,
  );
  recorder.step(record, "Confirmed approved member can read owner's private post in UI and API");

  const outsiderPostFields = [
    { label: "Title", locator: outsiderPage.getByLabel("Title"), value: ctx.post.title },
    { label: "Body", locator: outsiderPage.getByLabel("Body"), value: ctx.post.body },
  ];
  const outsiderPostSubmit = { label: "Post", locator: outsiderPage.getByRole("button", { name: "Post", exact: true }) };
  await waitForFormReady({ fields: outsiderPostFields, submitButton: outsiderPostSubmit, waitForSubmitEnabled: false, timeoutMs: 15_000 });
  const createPostResPromise = outsiderPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/communities/${ctx.community.id}/posts`) && res.request().method() === "POST",
    { timeout: 15_000 },
  );
  await submitVerifiedForm({ fields: outsiderPostFields, submitButton: outsiderPostSubmit });
  const createPostRes = await createPostResPromise;
  assert(createPostRes.status() === 201, `Expected HTTP 201 creating post, got ${createPostRes.status()}`);
  const createdPost = await createPostRes.json();
  assert(createdPost?.author?.id === ctx.outsider.id, `Expected post author ${ctx.outsider.id}, got ${createdPost?.author?.id}`);
  assert(createdPost?.communityId === ctx.community.id, `Expected post communityId ${ctx.community.id}, got ${createdPost?.communityId}`);
  ctx.post.id = createdPost.id;

  await outsiderPage.getByRole("link", { name: ctx.post.title }).waitFor({ state: "visible", timeout: 15_000 });
  await recorder.shot(record, outsiderPage, "05-post-published");

  const feedRes = await apiFetch(outsiderPage, `/communities/${ctx.community.id}/posts`);
  assert(feedRes.status === 200, `GET posts failed (${feedRes.status})`);
  const found = (feedRes.json?.items || []).find((p) => p.id === ctx.post.id);
  assert(Boolean(found), "Published post not found in community feed API");
  recorder.step(record, "Published post verified in UI and API", { postId: ctx.post.id });
}

async function waitForRateLimitBudget(page, recorder, record, minRemaining) {
  const probe = await apiFetch(page, "/me");
  if (probe.status === 429 || (probe.rateRemaining !== null && probe.rateRemaining < minRemaining)) {
    const waitSeconds = (probe.rateReset !== null && Number.isFinite(probe.rateReset) ? probe.rateReset : 60) + 1;
    recorder.step(record, `Waiting ${waitSeconds}s for API rate-limit window reset`, {
      remaining: probe.rateRemaining,
      needed: minRemaining,
    });
    await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000));
  }
}

async function reportDecideAndAudit(ownerPage, inviteePage, outsiderPage, staffPage, recorder, record, ctx, opts) {
  // All four browser contexts share 127.0.0.1 and Spark's real 120/min IP cap; wait for a fresh window if needed.
  await waitForRateLimitBudget(inviteePage, recorder, record, 35);

  // Regular non-staff user must be refused on /admin API endpoints and /admin screen.
  const memberReportsRes = await apiFetch(inviteePage, "/admin/reports");
  assert(
    memberReportsRes.status === 403 && memberReportsRes.json?.code === "insufficient_permissions",
    `Expected regular user GET /admin/reports to return 403 insufficient_permissions, got ${memberReportsRes.status} ${memberReportsRes.json?.code || ""}`.trim(),
  );
  const memberAuditRes = await apiFetch(inviteePage, "/admin/audit-logs");
  assert(
    memberAuditRes.status === 403 && memberAuditRes.json?.code === "insufficient_permissions",
    `Expected regular user GET /admin/audit-logs to return 403 insufficient_permissions, got ${memberAuditRes.status} ${memberAuditRes.json?.code || ""}`.trim(),
  );
  await inviteePage.goto(`${ctx.baseUrl}/admin`, { waitUntil: "domcontentloaded" });
  await inviteePage.getByRole("heading", { name: "This area is for Spark staff" }).waitFor({ state: "visible", timeout: 15_000 });
  assert((await inviteePage.getByRole("navigation", { name: "Admin sections" }).count()) === 0, "Regular user must not see admin navigation");
  assert((await inviteePage.locator("#admin-main").count()) === 0, "Regular user must not see admin main content");
  await recorder.shot(record, inviteePage, "00-member-admin-refused");
  recorder.step(record, "Confirmed regular user is refused on /admin/reports, /admin/audit-logs, and /admin page");

  await ownerPage.getByRole("link", { name: "View community" }).click();
  await ownerPage.waitForURL(`**/communities/${ctx.community.slug}`, { timeout: 15_000 });
  await ownerPage.getByRole("button", { name: `More actions for ${ctx.post.title}` }).waitFor({ state: "visible", timeout: 20_000 });
  await ownerPage.getByRole("button", { name: `More actions for ${ctx.post.title}` }).click();
  await ownerPage.getByRole("menuitem", { name: "Report" }).click();
  const reportDialog = ownerPage.getByRole("dialog");
  await reportDialog.waitFor({ state: "visible", timeout: 10_000 });
  const spamRadio = { label: "Spam", locator: reportDialog.getByRole("radio", { name: /^Spam/i }) };
  const reportFields = [
    { label: "Details", locator: reportDialog.getByLabel(/Details/i), value: `Automated report check ${ctx.runId}` },
  ];
  const reportSubmit = { label: "Send", locator: reportDialog.getByRole("button", { name: "Send" }) };
  await waitForFormReady({ fields: reportFields, radios: [spamRadio], submitButton: reportSubmit, waitForSubmitEnabled: false, timeoutMs: 10_000 });
  await recorder.shot(record, ownerPage, "01-report-dialog-before");

  const reportResPromise = ownerPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/posts/${ctx.post.id}/reports`) && res.request().method() === "POST",
    { timeout: 15_000 },
  );
  await submitVerifiedForm({ fields: reportFields, radios: [spamRadio], submitButton: reportSubmit });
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
  await staffPage.goto(`${ctx.baseUrl}/login?redirect=%2Fadmin%2Freports`, { waitUntil: "load" });
  const loginFields = [
    { label: "Work email", locator: staffPage.getByLabel(/Work email/i), value: opts.staffEmail },
    { label: "Password", locator: staffPage.getByLabel(/^Password/i), value: opts.staffPassword, secret: true },
  ];
  const loginSubmit = { label: "Sign in", locator: staffPage.getByRole("button", { name: "Sign in" }) };
  await waitForFormReady({ fields: loginFields, submitButton: loginSubmit, waitForSubmitEnabled: true, timeoutMs: 20_000 });
  await submitVerifiedForm({ fields: loginFields, submitButton: loginSubmit });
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
  const reasonFields = [
    { label: "Reason", locator: reasonDialog.locator("textarea"), value: reasonText },
  ];
  const reasonSubmit = { label: "Hide content", locator: reasonDialog.getByRole("button", { name: "Hide content" }) };
  await waitForFormReady({ fields: reasonFields, submitButton: reasonSubmit, waitForSubmitEnabled: true, timeoutMs: 10_000 });

  const actionResPromise = staffPage.waitForResponse(
    (res) => res.url().includes(`/api/v1/admin/reports/${reportId}/actions`) && res.request().method() === "POST",
    { timeout: 15_000 },
  );
  await submitVerifiedForm({ fields: reasonFields, submitButton: reasonSubmit });
  const actionRes = await actionResPromise;
  assert(actionRes.status() === 200, `Expected HTTP 200 resolving report, got ${actionRes.status()}`);
  await staffPage.getByText("Content hidden and its open reports resolved.").waitFor({ state: "visible", timeout: 15_000 });
  await recorder.shot(record, staffPage, "04-staff-report-hidden");
  recorder.step(record, "Staff hid reported content with reason");

  // Confirm hidden post is no longer visible to the member author, while the owner's post stays visible.
  const authorPostCheck = await apiFetch(outsiderPage, `/posts/${ctx.post.id}`);
  assert(authorPostCheck.status === 404, `Expected hidden post to answer 404 to non-moderator author, got ${authorPostCheck.status}`);
  const authorFeedCheck = await apiFetch(outsiderPage, `/communities/${ctx.community.id}/posts`);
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

export async function runJourneys({ browser, config, opts, recorder, runId, getServiceErrorLogs }) {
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
    outsider: {
      id: null,
      displayName: "Verify Outsider",
      email: `verify-${shortRun}-outsider@spark.test`,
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
  const outsiderContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const staffContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ownerPage = await ownerContext.newPage();
  const inviteePage = await inviteeContext.newPage();
  const outsiderPage = await outsiderContext.newPage();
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
      if (typeof getServiceErrorLogs === "function") {
        recorder.recordServiceErrorLogs(record, getServiceErrorLogs());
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
        (rec) => createAndMoveTaskWithConflict(ownerPage, inviteePage, outsiderPage, recorder, rec, ctx),
        [["owner", ownerPage], ["invitee", inviteePage], ["outsider", outsiderPage]],
      );
    }

    if (needCommunityPost) {
      await runOne(
        "j4",
        "Request private community access, approve, publish post",
        ["US-C1", "US-C2", "US-D2"],
        (rec) => joinPrivateCommunityAndPost(ownerPage, outsiderPage, recorder, rec, ctx),
        [["owner", ownerPage], ["outsider", outsiderPage]],
      );
    }

    if (needReport) {
      await runOne(
        "j5",
        "Report post, decide as staff, confirm audit log",
        ["US-G1", "US-G2", "US-G3"],
        (rec) => reportDecideAndAudit(ownerPage, inviteePage, outsiderPage, staffPage, recorder, rec, ctx, opts),
        [["owner", ownerPage], ["invitee", inviteePage], ["outsider", outsiderPage], ["staff", staffPage]],
      );
    }
  } finally {
    await Promise.allSettled([ownerContext.close(), inviteeContext.close(), outsiderContext.close(), staffContext.close()]);
  }
}
