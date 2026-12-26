import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = { pathname: "/w/northstar" };
const router = { replace: vi.fn(), push: vi.fn() };

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: "northstar" }),
}));

import { useEffect } from "react";
import { AuthProvider, useAuth } from "../src/app/auth-context";
import { EMAIL_UNVERIFIED_EVENT, SESSION_EXPIRED_EVENT } from "../src/app/_lib/http";

const ME_PAYLOAD = {
  user: { id: "u1", email: "casey@example.com", displayName: "Casey Member", avatarUrl: null, emailVerified: true },
  workspaces: [{ workspaceId: "w1", workspaceName: "Northstar", workspaceSlug: "northstar", role: "owner" }],
  platformRoles: ["platform_admin"],
};

function okMe() {
  return new Response(JSON.stringify(ME_PAYLOAD), { status: 200, headers: { "content-type": "application/json" } });
}

function statusResponse(status: number, code: string) {
  return new Response(JSON.stringify({ code, detail: `HTTP ${status}` }), {
    status,
    headers: { "content-type": "application/problem+json" },
  });
}

function ProtectedProbe() {
  const { user, workspaces, platformRoles, isAuthenticated, isLoading, refreshSession } = useAuth();
  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace("/login?redirect=%2Fw%2Fnorthstar");
    }
  }, [isAuthenticated, isLoading]);

  if (isLoading) return <p>Loading session</p>;
  if (!isAuthenticated) return <p>Signed out view</p>;
  return (
    <div>
      <p>Protected workspace content</p>
      <p data-testid="user-email">{user?.email}</p>
      <p data-testid="workspace-count">{workspaces.length}</p>
      <p data-testid="role-count">{platformRoles.length}</p>
      <button onClick={() => void refreshSession()} type="button">Refresh session</button>
    </div>
  );
}

beforeEach(() => {
  nav.pathname = "/w/northstar";
  router.replace.mockClear();
  router.push.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AuthProvider session error handling", () => {
  it.each([
    ["429", () => statusResponse(429, "rate_limited")],
    ["500", () => statusResponse(500, "internal_error")],
    ["network failure", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("keeps the signed-in user when refreshSession encounters %s", async (_label, nextResponse) => {
    let call = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      call += 1;
      return call === 1 ? okMe() : nextResponse();
    }));

    render(
      <AuthProvider>
        <ProtectedProbe />
      </AuthProvider>,
    );

    expect(await screen.findByText("Protected workspace content")).toBeInTheDocument();
    expect(screen.getByTestId("user-email")).toHaveTextContent("casey@example.com");
    expect(screen.getByTestId("workspace-count")).toHaveTextContent("1");
    expect(screen.getByTestId("role-count")).toHaveTextContent("1");

    await userEvent.click(screen.getByRole("button", { name: "Refresh session" }));

    await waitFor(() => expect(call).toBe(2));
    expect(screen.getByText("Protected workspace content")).toBeInTheDocument();
    expect(screen.getByTestId("user-email")).toHaveTextContent("casey@example.com");
    expect(screen.getByTestId("workspace-count")).toHaveTextContent("1");
    expect(screen.getByTestId("role-count")).toHaveTextContent("1");
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("clears the signed-in user when refreshSession returns 401", async () => {
    let call = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      call += 1;
      return call === 1 ? okMe() : statusResponse(401, "session_expired");
    }));

    render(
      <AuthProvider>
        <ProtectedProbe />
      </AuthProvider>,
    );

    expect(await screen.findByText("Protected workspace content")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Refresh session" }));

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?redirect=%2Fw%2Fnorthstar"));
    expect(screen.queryByText("Protected workspace content")).not.toBeInTheDocument();
  });

  it.each([
    ["429", () => statusResponse(429, "rate_limited"), /too many requests/i],
    ["500", () => statusResponse(500, "internal_error"), /could not check your session/i],
    ["network failure", () => Promise.reject(new TypeError("Failed to fetch")), /unable to reach spark/i],
  ])("shows retry error without redirecting or showing protected content when initial /me hits %s", async (_label, firstResponse, messagePattern) => {
    let call = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      call += 1;
      return call === 1 ? firstResponse() : okMe();
    }));

    render(
      <AuthProvider>
        <ProtectedProbe />
      </AuthProvider>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(messagePattern);
    expect(screen.queryByText("Protected workspace content")).not.toBeInTheDocument();
    expect(screen.queryByText("Signed out view")).not.toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Protected workspace content")).toBeInTheDocument();
    expect(screen.getByTestId("user-email")).toHaveTextContent("casey@example.com");
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("proceeds to signed-out redirect when retry after initial 500 returns 401", async () => {
    let call = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      call += 1;
      return call === 1 ? statusResponse(500, "internal_error") : statusResponse(401, "unauthenticated");
    }));

    render(
      <AuthProvider>
        <ProtectedProbe />
      </AuthProvider>,
    );

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?redirect=%2Fw%2Fnorthstar"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("redirects normally without an error banner when initial /me returns 401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => statusResponse(401, "unauthenticated")));

    render(
      <AuthProvider>
        <ProtectedProbe />
      </AuthProvider>,
    );

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?redirect=%2Fw%2Fnorthstar"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Protected workspace content")).not.toBeInTheDocument();
  });

  it("keeps public and auth-link routes mounted on initial /me failure so fragment tokens and sign-in are not lost", async () => {
    nav.pathname = "/reset-password";
    vi.stubGlobal("fetch", vi.fn(async () => statusResponse(500, "internal_error")));

    render(
      <AuthProvider>
        <p>Reset form with in-memory token</p>
      </AuthProvider>,
    );

    expect(await screen.findByText("Reset form with in-memory token")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("blocks /communities/[slug]/manage on initial /me failure", async () => {
    nav.pathname = "/communities/founders/manage";
    vi.stubGlobal("fetch", vi.fn(async () => statusResponse(429, "rate_limited")));

    render(
      <AuthProvider>
        <p>Manage secret content</p>
      </AuthProvider>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(/too many requests/i);
    expect(screen.queryByText("Manage secret content")).not.toBeInTheDocument();
  });

  it("clears isLoading when oauthSignup succeeds before initial /me settles", async () => {
    let finishMe: (res: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/v1/me") {
        return new Promise<Response>((resolve) => {
          finishMe = resolve;
        });
      }
      return new Response(JSON.stringify(ME_PAYLOAD), { status: 201, headers: { "content-type": "application/json" } });
    }));

    function OAuthProbe() {
      const { isAuthenticated, isLoading, oauthSignup } = useAuth();
      return (
        <div>
          <p data-testid="state">{isLoading ? "loading" : isAuthenticated ? "signed-in" : "signed-out"}</p>
          <button onClick={() => void oauthSignup("Casey Member")} type="button">Finish OAuth</button>
        </div>
      );
    }

    render(
      <AuthProvider>
        <OAuthProbe />
      </AuthProvider>,
    );

    expect(screen.getByTestId("state")).toHaveTextContent("loading");
    await userEvent.click(screen.getByRole("button", { name: "Finish OAuth" }));
    expect(await screen.findByTestId("state")).toHaveTextContent("signed-in");

    finishMe(statusResponse(401, "unauthenticated"));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-in"));
  });

  it("ignores stale refreshSession responses that started before EMAIL_UNVERIFIED_EVENT", async () => {
    let call = 0;
    let finishRefresh: (res: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(async () => {
      call += 1;
      if (call === 1) return okMe();
      return new Promise<Response>((resolve) => {
        finishRefresh = resolve;
      });
    }));

    function Probe() {
      const { user, refreshSession } = useAuth();
      return (
        <div>
          <p data-testid="verified">{String(user?.emailVerified)}</p>
          <button onClick={() => void refreshSession()} type="button">Refresh</button>
        </div>
      );
    }

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    expect(await screen.findByTestId("verified")).toHaveTextContent("true");
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(call).toBe(2));

    window.dispatchEvent(new Event(EMAIL_UNVERIFIED_EVENT));
    await waitFor(() => expect(screen.getByTestId("verified")).toHaveTextContent("false"));

    finishRefresh(okMe());
    await waitFor(() => expect(screen.getByTestId("verified")).toHaveTextContent("false"));
  });

  it("does not resurrect the session when logout or SESSION_EXPIRED_EVENT beats an in-flight login", async () => {
    let finishLogin: (res: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/v1/me") return statusResponse(401, "unauthenticated");
      return new Promise<Response>((resolve) => {
        finishLogin = resolve;
      });
    }));

    function Probe() {
      const { isAuthenticated, login } = useAuth();
      return (
        <div>
          <p data-testid="auth">{String(isAuthenticated)}</p>
          <button onClick={() => void login("casey@example.com", "password1234")} type="button">Sign in</button>
        </div>
      );
    }

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    expect(await screen.findByTestId("auth")).toHaveTextContent("false");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    finishLogin(okMe());

    await waitFor(() => expect(screen.getByTestId("auth")).toHaveTextContent("false"));
  });

  it("reports server error copy for non-JSON 200 and rejects malformed user payloads", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>proxy error</html>", { status: 200, headers: { "content-type": "text/html" } })));

    const first = render(
      <AuthProvider>
        <ProtectedProbe />
      </AuthProvider>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not check your session/i);
    first.unmount();

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ user: { id: "" }, platformRoles: "super_admin" }), { status: 200, headers: { "content-type": "application/json" } })));
    render(
      <AuthProvider>
        <ProtectedProbe />
      </AuthProvider>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not check your session/i);
  });

  it("normalizes non-array platformRoles to an empty array", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ user: ME_PAYLOAD.user, workspaces: [], platformRoles: "super_admin" }),
      { status: 200, headers: { "content-type": "application/json" } },
    )));

    render(
      <AuthProvider>
        <ProtectedProbe />
      </AuthProvider>,
    );

    expect(await screen.findByText("Protected workspace content")).toBeInTheDocument();
    expect(screen.getByTestId("role-count")).toHaveTextContent("0");
  });

  it("finishes initial /me loading when EMAIL_UNVERIFIED_EVENT fires in flight and keeps emailVerified false", async () => {
    let finishMe: (res: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(async () => new Promise<Response>((resolve) => {
      finishMe = resolve;
    })));

    function Probe() {
      const { user, isLoading, isAuthenticated } = useAuth();
      return <p data-testid="probe">{`${isLoading}|${isAuthenticated}|${user?.emailVerified}`}</p>;
    }

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    expect(screen.getByTestId("probe")).toHaveTextContent("true|false|undefined");
    window.dispatchEvent(new Event(EMAIL_UNVERIFIED_EVENT));
    finishMe(okMe());

    await waitFor(() => expect(screen.getByTestId("probe")).toHaveTextContent("false|true|false"));
  });

  it("returns success: false when login is superseded by SESSION_EXPIRED_EVENT", async () => {
    let finishLogin: (res: Response) => void = () => {};
    let loginResult: { success: boolean } | null = null;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/v1/me") return statusResponse(401, "unauthenticated");
      return new Promise<Response>((resolve) => {
        finishLogin = resolve;
      });
    }));

    function Probe() {
      const { login } = useAuth();
      return <button onClick={() => void login("casey@example.com", "password1234").then((r) => { loginResult = r; })} type="button">Sign in</button>;
    }

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    finishLogin(okMe());

    await waitFor(() => expect(loginResult).toEqual({ success: false, error: "Session changed. Please sign in again." }));
  });

  it("returns status 0 (not 409) when oauthSignup is superseded so OAuthSignupPage does not show account-exists copy", async () => {
    let finishOAuth: (res: Response) => void = () => {};
    let oauthResult: unknown = null;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/v1/me") return statusResponse(401, "unauthenticated");
      return new Promise<Response>((resolve) => {
        finishOAuth = resolve;
      });
    }));

    function Probe() {
      const { oauthSignup } = useAuth();
      return <button onClick={() => void oauthSignup("Casey Member").then((r) => { oauthResult = r; })} type="button">Confirm OAuth</button>;
    }

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Confirm OAuth" }));
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    finishOAuth(new Response(JSON.stringify(ME_PAYLOAD), { status: 201, headers: { "content-type": "application/json" } }));

    await waitFor(() => expect(oauthResult).toEqual({
      success: false,
      status: 0,
      code: "session_changed",
      error: "Session changed. Please try again.",
    }));
  });

  it("rejects whitespace-only user.id and does not fall back to user.platformRoles when top-level platformRoles is malformed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ user: { id: "   " }, workspaces: [], platformRoles: [] }), { status: 200, headers: { "content-type": "application/json" } })));
    const first = render(
      <AuthProvider>
        <ProtectedProbe />
      </AuthProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not check your session/i);
    first.unmount();

    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ user: { ...ME_PAYLOAD.user, platformRoles: ["super_admin"] }, workspaces: [], platformRoles: "not-an-array" }),
      { status: 200, headers: { "content-type": "application/json" } },
    )));
    render(
      <AuthProvider>
        <ProtectedProbe />
      </AuthProvider>,
    );
    expect(await screen.findByText("Protected workspace content")).toBeInTheDocument();
    expect(screen.getByTestId("role-count")).toHaveTextContent("0");
  });
});
