import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { empty, json, mockApi } from "./account-fixtures";

const router = { replace: vi.fn(), push: vi.fn() };
const auth = {
  isAuthenticated: true,
  isLoading: false,
  platformRoles: [] as string[],
  user: { id: "u1", displayName: "Casey Member", email: "casey@example.com", avatarUrl: null, emailVerified: true } as { id: string; displayName: string; email: string; avatarUrl: null; emailVerified?: boolean },
  workspaces: [] as unknown[],
  logout: vi.fn(async () => {}),
  refreshSession: vi.fn(async () => {}),
};

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/settings/account",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
vi.mock("../src/app/auth-context", () => ({ useAuth: () => auth }));

import AccountSettingsPage from "../src/app/settings/account/page";
import { resetUnreadCountForTests } from "../src/app/_lib/use-unread-count";

const sessions = {
  items: [
    { id: "s-here", createdAt: "2026-11-18T09:00:00.000Z", lastSeenAt: "2026-11-19T09:00:00.000Z", expiresAt: "2026-12-18T09:00:00.000Z", method: "password", device: "Chrome on Windows", current: true },
    { id: "s-phone", createdAt: "2026-11-10T09:00:00.000Z", lastSeenAt: "2026-11-17T09:00:00.000Z", expiresAt: "2026-12-10T09:00:00.000Z", method: "password", device: "Safari on iOS", current: false },
    { id: "s-old", createdAt: "2026-11-01T09:00:00.000Z", lastSeenAt: "2026-11-02T09:00:00.000Z", expiresAt: "2026-12-01T09:00:00.000Z", method: "password", device: null, current: false },
  ],
};

beforeEach(() => {
  resetUnreadCountForTests();
  router.replace.mockClear();
  auth.refreshSession.mockClear();
  auth.isAuthenticated = true;
  auth.isLoading = false;
  auth.user = { id: "u1", displayName: "Casey Member", email: "casey@example.com", avatarUrl: null, emailVerified: true };
});
afterEach(() => vi.unstubAllGlobals());

const base = { "GET /api/v1/auth/sessions": json(sessions), "GET /api/v1/notifications/unread-count": json({ count: 0 }) };

async function typePasswords(current: string, next: string, confirm = next) {
  const card = screen.getByRole("region", { name: "Password" });
  if (current) await userEvent.type(within(card).getByLabelText("Current password"), current);
  await userEvent.type(within(card).getByLabelText("New password"), next);
  await userEvent.type(within(card).getByLabelText("Confirm new password"), confirm);
  return card;
}

describe("account settings: password", () => {
  it("sends the current and new password and reports the devices signed out", async () => {
    const calls = mockApi({ ...base, "POST /api/v1/auth/password/change": json({ status: "changed", otherSessionsRevoked: 2 }) });
    render(<AccountSettingsPage />);
    const card = await typePasswords("old-password-123", "new-password-4567");
    await userEvent.click(within(card).getByRole("button", { name: "Change password" }));
    expect(await within(card).findByRole("status")).toHaveTextContent("Password changed. We signed out 2 other devices.");
    expect(calls.find((call) => call.key === "POST /api/v1/auth/password/change")?.body).toEqual({ currentPassword: "old-password-123", newPassword: "new-password-4567" });
  });

  it("says so when no other device was signed in", async () => {
    mockApi({ ...base, "POST /api/v1/auth/password/change": json({ status: "changed", otherSessionsRevoked: 0 }) });
    render(<AccountSettingsPage />);
    const card = await typePasswords("old-password-123", "new-password-4567");
    await userEvent.click(within(card).getByRole("button", { name: "Change password" }));
    expect(await within(card).findByRole("status")).toHaveTextContent("Password changed. No other devices were signed in.");
  });

  it("requires the current password when the account has one", async () => {
    mockApi({ ...base, "POST /api/v1/auth/password/change": json({ code: "wrong_password", detail: "Current password is incorrect." }, 403) });
    render(<AccountSettingsPage />);
    const card = await typePasswords("", "new-password-4567");
    await userEvent.click(within(card).getByRole("button", { name: "Change password" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("Enter your current password.");
  });

  it("shows when the current password is wrong", async () => {
    mockApi({ ...base, "POST /api/v1/auth/password/change": json({ code: "wrong_password", detail: "Current password is incorrect." }, 403) });
    render(<AccountSettingsPage />);
    const card = await typePasswords("not-the-password", "new-password-4567");
    await userEvent.click(within(card).getByRole("button", { name: "Change password" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("Current password is incorrect.");
  });

  it("applies the strength rules and the match check before calling the API", async () => {
    const calls = mockApi(base);
    render(<AccountSettingsPage />);
    const card = await typePasswords("old-password-123", "short");
    await userEvent.click(within(card).getByRole("button", { name: "Change password" }));
    expect(within(card).getByRole("alert")).toHaveTextContent("Password must be at least 12 characters.");
    await userEvent.clear(within(card).getByLabelText("New password"));
    await userEvent.type(within(card).getByLabelText("New password"), "new-password-4567");
    await userEvent.click(within(card).getByRole("button", { name: "Change password" }));
    expect(within(card).getByRole("alert")).toHaveTextContent("The passwords do not match.");
    expect(calls.some((call) => call.key === "POST /api/v1/auth/password/change")).toBe(false);
  });
});

describe("account settings: sessions", () => {
  it("marks this device and lists the others with their last activity", async () => {
    mockApi(base);
    render(<AccountSettingsPage />);
    const card = await screen.findByRole("region", { name: "Sessions" });
    const rows = await within(card).findAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText("Chrome on Windows")).toBeInTheDocument();
    expect(within(rows[0]).getByText("This device")).toBeInTheDocument();
    expect(within(rows[0]).queryByRole("button")).not.toBeInTheDocument();
    expect(within(rows[1]).getByText(/Last active/)).toBeInTheDocument();
    expect(within(rows[2]).getByText("Unknown device")).toBeInTheDocument();
  });

  it("signs out another device", async () => {
    const calls = mockApi({ ...base, "DELETE /api/v1/auth/sessions/s-phone": empty() });
    render(<AccountSettingsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign out Safari on iOS" }));
    await waitFor(() => expect(screen.queryByText("Safari on iOS")).not.toBeInTheDocument());
    const revoke = calls.find((call) => call.key === "DELETE /api/v1/auth/sessions/s-phone");
    expect(revoke?.headers["content-type"]).toBeUndefined();
  });

  it("signs out all other devices without a JSON content type", async () => {
    const calls = mockApi({ ...base, "POST /api/v1/auth/sessions/revoke-others": json({ revoked: 2 }) });
    render(<AccountSettingsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign out all other devices" }));
    expect(await screen.findByText("Signed out 2 other devices.")).toBeInTheDocument();
    const call = calls.find((item) => item.key === "POST /api/v1/auth/sessions/revoke-others");
    expect(call?.body).toBeUndefined();
    expect(call?.headers["content-type"]).toBeUndefined();
    expect(screen.queryByText("Safari on iOS")).not.toBeInTheDocument();
    expect(screen.getByText("Chrome on Windows")).toBeInTheDocument();
  });

  it("shows the connected accounts card (details in account-connected.test.tsx)", async () => {
    mockApi(base);
    render(<AccountSettingsPage />);
    const card = await screen.findByRole("region", { name: "Connected accounts" });
    expect(card).toHaveTextContent("Sign in with Google or GitHub instead of a password.");
  });
});

describe("account settings: access", () => {
  it("sends signed-out visitors to sign in", () => {
    auth.isAuthenticated = false;
    mockApi({});
    render(<AccountSettingsPage />);
    expect(router.replace).toHaveBeenCalledWith("/login?redirect=%2Fsettings%2Faccount");
  });

  it("sends an unverified person to verify their email", () => {
    auth.user = { ...auth.user, emailVerified: false };
    mockApi({});
    render(<AccountSettingsPage />);
    expect(router.replace).toHaveBeenCalledWith("/verify-email");
  });
});
