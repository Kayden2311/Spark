import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TOKEN, json, mockApi } from "./account-fixtures";

const router = { replace: vi.fn(), push: vi.fn() };
const search = { params: new URLSearchParams() };
const auth = { isAuthenticated: false, isLoading: false, platformRoles: [] as string[], user: null, workspaces: [] as unknown[], login: vi.fn(), logout: vi.fn(), refreshSession: vi.fn(async () => {}) };

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/reset-password",
  useSearchParams: () => search.params,
  useParams: () => ({}),
}));
vi.mock("../src/app/auth-context", () => ({ useAuth: () => auth }));

import LoginPage from "../src/app/login/page";
import ResetPasswordPage from "../src/app/reset-password/page";

const STRONG = "a-long-password-123";

beforeEach(() => {
  router.replace.mockClear();
  router.push.mockClear();
  search.params = new URLSearchParams();
  window.history.replaceState(null, "", `/reset-password#token=${TOKEN}`);
});
afterEach(() => vi.unstubAllGlobals());

async function fill(password: string, confirm = password) {
  await userEvent.type(screen.getByLabelText("New password"), password);
  await userEvent.type(screen.getByLabelText("Confirm new password"), confirm);
}

describe("reset password page", () => {
  it("strips the token from the address bar and never renders it", () => {
    mockApi({});
    render(<ResetPasswordPage />);
    expect(window.location.hash).toBe("");
    expect(window.location.href).not.toContain(TOKEN);
    expect(document.body.textContent).not.toContain(TOKEN);
  });

  it("applies the sign-up strength rules and requires a match", async () => {
    const calls = mockApi({});
    render(<ResetPasswordPage />);
    await fill("short");
    await userEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Password must be at least 12 characters.");
    await userEvent.clear(screen.getByLabelText("New password"));
    await userEvent.clear(screen.getByLabelText("Confirm new password"));
    await fill(STRONG, "something-else-123");
    await userEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The passwords do not match.");
    expect(calls).toEqual([]);
  });

  it("sends the token and password, then goes to sign in", async () => {
    const calls = mockApi({ "POST /api/v1/auth/password/reset": json({ status: "reset" }) });
    render(<ResetPasswordPage />);
    await fill(STRONG);
    await userEvent.click(screen.getByRole("button", { name: "Update password" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login?notice=password-reset"));
    expect(calls[0].body).toEqual({ token: TOKEN, password: STRONG });
  });

  it("shows the expired copy with a way to request a new link", async () => {
    mockApi({ "POST /api/v1/auth/password/reset": json({ code: "token_expired" }, 410) });
    render(<ResetPasswordPage />);
    await fill(STRONG);
    await userEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByText("This link has expired. Request a new one.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Request a new link" })).toHaveAttribute("href", "/forgot-password");
  });

  it("shows the used copy for an unknown or used link", async () => {
    mockApi({ "POST /api/v1/auth/password/reset": json({ code: "invalid_token" }, 400) });
    render(<ResetPasswordPage />);
    await fill(STRONG);
    await userEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByText("This link was already used or isn't valid.")).toBeInTheDocument();
  });

  it("tells a reload to open the emailed link again instead of calling it used", async () => {
    window.history.replaceState(null, "", "/reset-password");
    const calls = mockApi({});
    render(<ResetPasswordPage />);
    expect(await screen.findByText("Open the link from your email again to choose a new password.")).toBeInTheDocument();
    expect(screen.queryByText("This link was already used or isn't valid.")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it("shows the invalid copy for a malformed fragment token", async () => {
    window.history.replaceState(null, "", "/reset-password#token=nope");
    mockApi({});
    render(<ResetPasswordPage />);
    expect(await screen.findByText("This link was already used or isn't valid.")).toBeInTheDocument();
  });
});

describe("sign-in after a reset", () => {
  it("shows the success notice", () => {
    search.params = new URLSearchParams("notice=password-reset");
    render(<LoginPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Password updated — sign in with your new password.");
  });
});
