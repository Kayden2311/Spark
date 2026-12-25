import { act, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { json, mockApi } from "./account-fixtures";

// A router whose replace() switches the visible page, like the real app, while AuthProvider stays mounted.
const nav = { path: "/settings/account", setPath: undefined as ((path: string) => void) | undefined };
const router = {
  replace: vi.fn((target: string) => nav.setPath?.(target)),
  push: vi.fn((target: string) => nav.setPath?.(target)),
};

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => nav.path,
  useSearchParams: () => new URLSearchParams(nav.path.split("?")[1] ?? ""),
  useParams: () => ({}),
}));

import { AuthProvider, useAuth } from "../src/app/auth-context";
import LoginPage from "../src/app/login/page";
import AccountSettingsPage from "../src/app/settings/account/page";
import { SESSION_EXPIRED_EVENT } from "../src/app/_lib/http";
import { resetUnreadCountForTests } from "../src/app/_lib/use-unread-count";

const me = { user: { id: "u1", email: "casey@example.com", displayName: "Casey Member", avatarUrl: null, emailVerified: true }, workspaces: [], platformRoles: [] };

function Shell() {
  const [path, setPath] = useState(nav.path);
  useEffect(() => {
    nav.setPath = (next) => {
      nav.path = next;
      setPath(next);
    };
  }, []);
  return path.startsWith("/login") ? <LoginPage /> : <AccountSettingsPage />;
}

beforeEach(() => {
  resetUnreadCountForTests();
  router.replace.mockClear();
  router.push.mockClear();
  nav.path = "/settings/account";
});
afterEach(() => vi.unstubAllGlobals());

describe("remote session revocation", () => {
  it("lands on /login once and stays there when the account page gets a 401", async () => {
    const calls = mockApi({
      "GET /api/v1/me": json(me),
      "GET /api/v1/auth/sessions": json({ code: "session_expired" }, 401),
      "GET /api/v1/notifications/unread-count": json({ count: 0 }),
    });
    render(
      <AuthProvider>
        <Shell />
      </AuthProvider>,
    );
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?redirect=%2Fsettings%2Faccount"));
    // Give a stale-auth bounce back to the account page every chance to happen.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(nav.path).toBe("/login?redirect=%2Fsettings%2Faccount");
    expect(calls.filter((call) => call.key === "GET /api/v1/auth/sessions")).toHaveLength(1);
  });

  it("clears the signed-in user when any API reports an expired session", async () => {
    mockApi({ "GET /api/v1/me": json(me) });
    function Probe() {
      const { isAuthenticated, isLoading } = useAuth();
      return <p>{isLoading ? "loading" : isAuthenticated ? "signed in" : "signed out"}</p>;
    }
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    expect(await screen.findByText("signed in")).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    });
    expect(screen.getByText("signed out")).toBeInTheDocument();
  });
});
