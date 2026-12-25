import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { json, mockApi } from "./account-fixtures";

const router = { replace: vi.fn(), push: vi.fn() };
let query = new URLSearchParams();
const auth = {
  isAuthenticated: true,
  isLoading: false,
  platformRoles: [] as string[],
  user: { id: "u1", displayName: "Casey Member", email: "casey@example.com", avatarUrl: null, emailVerified: true },
  workspaces: [] as unknown[],
  logout: vi.fn(async () => {}),
  refreshSession: vi.fn(async () => {}),
};

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/settings/account",
  useSearchParams: () => query,
  useParams: () => ({}),
}));
vi.mock("../src/app/auth-context", () => ({ useAuth: () => auth }));

import AccountSettingsPage from "../src/app/settings/account/page";
import { resetUnreadCountForTests } from "../src/app/_lib/use-unread-count";

const providerList = {
  items: [
    { id: "google", name: "Google", enabled: true },
    { id: "github", name: "GitHub", enabled: true },
  ],
};
const github = { provider: "github", email: "casey@gh.example", linkedAt: "2026-11-01T09:00:00.000Z", lastLoginAt: "2026-11-18T09:00:00.000Z" };
const base = {
  "GET /api/v1/auth/sessions": json({ items: [] }),
  "GET /api/v1/notifications/unread-count": json({ count: 0 }),
  "GET /api/v1/auth/oauth/providers": json(providerList),
};

beforeEach(() => {
  resetUnreadCountForTests();
  query = new URLSearchParams();
  router.replace.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

const card = async () => within(await screen.findByRole("region", { name: "Connected accounts" }));

describe("connected accounts card", () => {
  it("lists a row per provider with email and last used, and Connect or Disconnect", async () => {
    mockApi({ ...base, "GET /api/v1/auth/identities": json({ hasPassword: true, items: [github] }) });
    render(<AccountSettingsPage />);
    const view = await card();
    const row = (await view.findByText("GitHub")).closest("li") as HTMLElement;
    expect(within(row).getByText("casey@gh.example")).toBeInTheDocument();
    expect(within(row).getByText(/Last used/)).toHaveTextContent("Nov 18, 2026");
    expect(within(row).getByRole("button", { name: "Disconnect GitHub" })).toBeInTheDocument();
    const connect = view.getByRole("link", { name: "Connect Google" });
    expect(connect).toHaveAttribute("href", "/api/v1/auth/oauth/google/start?intent=link&returnTo=%2Fsettings%2Faccount");
  });

  it("disconnects a provider with DELETE and reports it", async () => {
    let linked = true;
    const calls = mockApi({
      ...base,
      "GET /api/v1/auth/identities": () => new Response(JSON.stringify({ hasPassword: true, items: linked ? [github] : [] }), { status: 200, headers: { "content-type": "application/json" } }),
      "DELETE /api/v1/auth/identities/github": () => {
        linked = false;
        return new Response(null, { status: 204 });
      },
    });
    render(<AccountSettingsPage />);
    const view = await card();
    await userEvent.click(await view.findByRole("button", { name: "Disconnect GitHub" }));
    expect(await view.findByRole("link", { name: "Connect GitHub" })).toBeInTheDocument();
    expect(view.getByRole("status")).toHaveTextContent("GitHub disconnected.");
    expect(calls.some((call) => call.key === "DELETE /api/v1/auth/identities/github")).toBe(true);
  });

  it("tells the person to set a password first when it is their last sign-in method", async () => {
    mockApi({
      ...base,
      "GET /api/v1/auth/identities": json({ hasPassword: false, items: [github] }),
      "DELETE /api/v1/auth/identities/github": json({ code: "last_sign_in_method" }, 409),
    });
    render(<AccountSettingsPage />);
    const view = await card();
    await userEvent.click(await view.findByRole("button", { name: "Disconnect GitHub" }));
    expect(await view.findByRole("alert")).toHaveTextContent("Set a password first, then disconnect.");
    expect(view.getByRole("button", { name: "Disconnect GitHub" })).toBeInTheDocument();
  });

  it("explains a 404 when the provider was already unlinked", async () => {
    mockApi({
      ...base,
      "GET /api/v1/auth/identities": json({ hasPassword: true, items: [github] }),
      "DELETE /api/v1/auth/identities/github": json({ code: "not_linked" }, 404),
    });
    render(<AccountSettingsPage />);
    const view = await card();
    await userEvent.click(await view.findByRole("button", { name: "Disconnect GitHub" }));
    expect(await view.findByRole("alert")).toHaveTextContent("GitHub is not connected to your account.");
  });

  it("shows the mock provider as a plain row when enabled", async () => {
    mockApi({
      ...base,
      "GET /api/v1/auth/oauth/providers": json({ items: [...providerList.items, { id: "mock", name: "Mock", enabled: true }] }),
      "GET /api/v1/auth/identities": json({ hasPassword: true, items: [] }),
    });
    render(<AccountSettingsPage />);
    const view = await card();
    expect(await view.findByRole("link", { name: "Connect Mock provider (dev)" })).toBeInTheDocument();
  });
});

describe("connected accounts banner", () => {
  it("announces a successful connection and cleans the URL", async () => {
    query = new URLSearchParams({ connected: "github" });
    mockApi({ ...base, "GET /api/v1/auth/identities": json({ hasPassword: true, items: [github] }) });
    render(<AccountSettingsPage />);
    const view = await card();
    expect(await view.findByText("GitHub connected.")).toBeInTheDocument();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/settings/account"));
  });

  it.each([
    ["provider_already_linked", "That provider is already connected to your account."],
    ["identity_in_use", "That account is already connected to another Spark user."],
    ["email_unverified", "Verify your email before connecting a sign-in provider."],
    ["cancelled", "Sign-in was cancelled."],
    ["state_invalid", "That connection attempt expired or was started from another session. Try again."],
  ])("shows the copy for oauth_error=%s", async (code, message) => {
    query = new URLSearchParams({ oauth_error: code });
    mockApi({ ...base, "GET /api/v1/auth/identities": json({ hasPassword: true, items: [] }) });
    render(<AccountSettingsPage />);
    const view = await card();
    expect(await view.findByRole("alert")).toHaveTextContent(message);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/settings/account"));
  });
});

describe("password card for an account without a password", () => {
  it("hides the current password field and is titled Set a password", async () => {
    const calls = mockApi({
      ...base,
      "GET /api/v1/auth/identities": json({ hasPassword: false, items: [github] }),
      "POST /api/v1/auth/password/change": json({ status: "changed", otherSessionsRevoked: 0 }),
    });
    render(<AccountSettingsPage />);
    const region = within(await screen.findByRole("region", { name: "Set a password" }));
    expect(region.queryByLabelText("Current password")).not.toBeInTheDocument();
    await userEvent.type(region.getByLabelText("New password"), "brand-new-password-1");
    await userEvent.type(region.getByLabelText("Confirm new password"), "brand-new-password-1");
    await userEvent.click(region.getByRole("button", { name: "Set password" }));
    await waitFor(() => expect(calls.find((call) => call.key === "POST /api/v1/auth/password/change")?.body).toEqual({ newPassword: "brand-new-password-1" }));
  });

  it("keeps the current password field when the account has a password", async () => {
    mockApi({ ...base, "GET /api/v1/auth/identities": json({ hasPassword: true, items: [] }) });
    render(<AccountSettingsPage />);
    const region = within(await screen.findByRole("region", { name: "Password" }));
    expect(region.getByLabelText("Current password")).toBeInTheDocument();
  });
});
