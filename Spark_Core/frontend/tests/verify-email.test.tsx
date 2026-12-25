import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TOKEN, json, mockApi } from "./account-fixtures";

type TestUser = { id: string; displayName: string; email: string; avatarUrl: null; emailVerified?: boolean };
const router = { replace: vi.fn(), push: vi.fn() };
const auth = {
  isAuthenticated: true,
  isLoading: false,
  platformRoles: [] as string[],
  user: null as TestUser | null,
  workspaces: [] as unknown[],
  logout: vi.fn(async () => {}),
  refreshSession: vi.fn(async () => {}),
};
const unverified: TestUser = { id: "u1", displayName: "Blake Rivers", email: "blake@example.com", avatarUrl: null, emailVerified: false };

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/verify-email",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
vi.mock("../src/app/auth-context", () => ({ useAuth: () => auth }));

import VerifyEmailPage from "../src/app/verify-email/page";

beforeEach(() => {
  auth.isAuthenticated = true;
  auth.isLoading = false;
  auth.user = unverified;
  router.replace.mockClear();
  router.push.mockClear();
  auth.logout.mockClear();
  auth.refreshSession.mockClear();
  window.history.replaceState(null, "", "/verify-email");
});
afterEach(() => vi.unstubAllGlobals());

describe("verify email page", () => {
  it("asks an unverified person to check their inbox", () => {
    mockApi({});
    render(<VerifyEmailPage />);
    expect(screen.getByRole("heading", { name: "Check your inbox" })).toBeInTheDocument();
    expect(screen.getByText(/blake@example\.com/)).toBeInTheDocument();
  });

  it("resends without a JSON content type or body", async () => {
    const calls = mockApi({ "POST /api/v1/auth/email-verification": json({ status: "queued" }, 202) });
    render(<VerifyEmailPage />);
    await userEvent.click(screen.getByRole("button", { name: "Resend email" }));
    expect(await screen.findByRole("status")).toHaveTextContent("We sent a new link to blake@example.com.");
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toBeUndefined();
    expect(calls[0].headers["content-type"]).toBeUndefined();
  });

  it("shows a cooldown message on 429", async () => {
    mockApi({ "POST /api/v1/auth/email-verification": json({ code: "rate_limit_exceeded" }, 429, { "Retry-After": "900" }) });
    render(<VerifyEmailPage />);
    await userEvent.click(screen.getByRole("button", { name: "Resend email" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many emails requested. Try again in 15 minutes.");
  });

  it("refreshes the session when the address turns out to be verified already", async () => {
    mockApi({ "POST /api/v1/auth/email-verification": json({ status: "verified" }, 200) });
    render(<VerifyEmailPage />);
    await userEvent.click(screen.getByRole("button", { name: "Resend email" }));
    await waitFor(() => expect(auth.refreshSession).toHaveBeenCalled());
  });

  it("offers to sign out when the address is wrong", async () => {
    mockApi({});
    render(<VerifyEmailPage />);
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(auth.logout).toHaveBeenCalled();
  });

  it("confirms with the fragment token, strips it and shows success", async () => {
    const calls = mockApi({ "POST /api/v1/auth/email-verification/confirm": json({ status: "verified" }) });
    window.history.replaceState(null, "", `/verify-email#token=${TOKEN}`);
    render(<VerifyEmailPage />);
    expect(await screen.findByRole("heading", { name: "Email confirmed" })).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toEqual({ token: TOKEN });
    expect(window.location.hash).toBe("");
    expect(window.location.href).not.toContain(TOKEN);
    expect(document.body.textContent).not.toContain(TOKEN);
    expect(auth.refreshSession).toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/workspace");
  });

  it("explains an expired link and offers a new one", async () => {
    mockApi({ "POST /api/v1/auth/email-verification/confirm": json({ code: "token_expired" }, 410) });
    window.history.replaceState(null, "", `/verify-email#token=${TOKEN}`);
    render(<VerifyEmailPage />);
    expect(await screen.findByText("This link has expired. Request a new one.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resend email" })).toBeInTheDocument();
  });

  it("explains a used or unknown link", async () => {
    mockApi({ "POST /api/v1/auth/email-verification/confirm": json({ code: "invalid_token" }, 400) });
    window.history.replaceState(null, "", `/verify-email#token=${TOKEN}`);
    render(<VerifyEmailPage />);
    expect(await screen.findByText("This link was already used or isn't valid.")).toBeInTheDocument();
  });

  it("does not call a rate-limited confirm 'Link not valid', and retries with the token kept in memory", async () => {
    let attempt = 0;
    const calls = mockApi({
      "POST /api/v1/auth/email-verification/confirm": () => {
        attempt += 1;
        return attempt === 1
          ? new Response(JSON.stringify({ code: "rate_limit_exceeded" }), { status: 429, headers: { "content-type": "application/json", "Retry-After": "600" } })
          : new Response(JSON.stringify({ status: "verified" }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    window.history.replaceState(null, "", `/verify-email#token=${TOKEN}`);
    render(<VerifyEmailPage />);
    expect(await screen.findByRole("heading", { name: "Something went wrong" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Too many attempts. Try again in 10 minutes.");
    expect(screen.queryByText("Link not valid")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Email confirmed" })).toBeInTheDocument();
    expect(calls.map((call) => call.body)).toEqual([{ token: TOKEN }, { token: TOKEN }]);
  });

  it("offers a retry after a network error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("failed to fetch"); }));
    window.history.replaceState(null, "", `/verify-email#token=${TOKEN}`);
    render(<VerifyEmailPage />);
    expect(await screen.findByRole("heading", { name: "Something went wrong" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("lets a verified signed-in person with a used link continue", async () => {
    auth.user = { ...unverified, emailVerified: true };
    mockApi({ "POST /api/v1/auth/email-verification/confirm": json({ code: "invalid_token" }, 400) });
    window.history.replaceState(null, "", `/verify-email#token=${TOKEN}`);
    render(<VerifyEmailPage />);
    expect(await screen.findByText("This link was already used or isn't valid.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/workspace");
    expect(screen.queryByRole("link", { name: /Sign in to request/ })).not.toBeInTheDocument();
  });

  it("rejects a malformed fragment token without calling the API", async () => {
    const calls = mockApi({});
    window.history.replaceState(null, "", "/verify-email#token=nope");
    render(<VerifyEmailPage />);
    expect(await screen.findByText("This link was already used or isn't valid.")).toBeInTheDocument();
    expect(calls).toEqual([]);
    expect(window.location.hash).toBe("");
  });

  it("sends a verified person on to their workspaces", () => {
    auth.user = { ...unverified, emailVerified: true };
    mockApi({});
    render(<VerifyEmailPage />);
    expect(router.replace).toHaveBeenCalledWith("/workspace");
  });

  it("asks a signed-out visitor to sign in", () => {
    auth.isAuthenticated = false;
    auth.user = null;
    mockApi({});
    render(<VerifyEmailPage />);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?redirect=%2Fverify-email");
  });
});
