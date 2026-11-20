import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { json, mockApi } from "./account-fixtures";

const router = { replace: vi.fn(), push: vi.fn() };
const oauthSignup = vi.fn();
const auth = { isAuthenticated: false, isLoading: false, user: null, oauthSignup };

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/signup/oauth",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../src/app/auth-context", () => ({ useAuth: () => auth }));
vi.mock("../src/app/hero-particles", () => ({ HeroParticles: () => null }));

import OAuthSignupPage from "../src/app/signup/oauth/page";

const pending = { provider: "github", email: "dana@example.com", emailVerified: true, displayName: "Dana Lee", avatarUrl: "https://avatars.example/dana.png", returnTo: "/workspace" };
const GET = "GET /api/v1/auth/oauth/signup";

beforeEach(() => {
  router.replace.mockClear();
  router.push.mockClear();
  oauthSignup.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("confirm OAuth sign-up", () => {
  it("shows the provider profile with a verified badge", async () => {
    mockApi({ [GET]: json(pending) });
    render(<OAuthSignupPage />);
    expect(await screen.findByLabelText("Display name")).toHaveValue("Dana Lee");
    expect(screen.getByText("dana@example.com")).toBeInTheDocument();
    expect(screen.getByText("Verified")).toBeInTheDocument();
    expect(screen.getByText("GitHub account")).toBeInTheDocument();
    expect(screen.queryByLabelText("Email")).not.toBeInTheDocument();
  });

  it("submits the edited name and routes a verified account to the workspace", async () => {
    mockApi({ [GET]: json(pending) });
    oauthSignup.mockResolvedValue({ success: true, user: { id: "u1", emailVerified: true } });
    render(<OAuthSignupPage />);
    const name = await screen.findByLabelText("Display name");
    await userEvent.clear(name);
    await userEvent.type(name, "Dana L.");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/workspace"));
    expect(oauthSignup).toHaveBeenCalledWith("Dana L.");
  });

  it("continues to the stored returnTo, such as an invitation, after sign-up", async () => {
    mockApi({ [GET]: json({ ...pending, returnTo: "/invitations/accept?token=abc" }) });
    oauthSignup.mockResolvedValue({ success: true, user: { id: "u1", emailVerified: true } });
    render(<OAuthSignupPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Create account" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/invitations/accept?token=abc"));
  });

  it("falls back to the workspace when the stored returnTo is not a path on this site", async () => {
    mockApi({ [GET]: json({ ...pending, returnTo: "//evil.example" }) });
    oauthSignup.mockResolvedValue({ success: true, user: { id: "u1", emailVerified: true } });
    render(<OAuthSignupPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Create account" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/workspace"));
  });

  it("still routes to /verify-email when the new account turns out unverified (defensive)", async () => {
    mockApi({ [GET]: json(pending) });
    oauthSignup.mockResolvedValue({ success: true, user: { id: "u1", emailVerified: false } });
    render(<OAuthSignupPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Create account" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/verify-email"));
  });

  it("requires a display name", async () => {
    mockApi({ [GET]: json(pending) });
    render(<OAuthSignupPage />);
    await userEvent.clear(await screen.findByLabelText("Display name"));
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a display name.");
    expect(oauthSignup).not.toHaveBeenCalled();
  });

  it("goes back to /signup when the sign-up session has expired on load", async () => {
    mockApi({ [GET]: json({ code: "signup_expired" }, 410) });
    render(<OAuthSignupPage />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/signup?oauth_error=signup_expired"));
  });

  it("goes back to /signup when the session expires on submit", async () => {
    mockApi({ [GET]: json(pending) });
    oauthSignup.mockResolvedValue({ success: false, status: 410, code: "signup_expired", error: "x" });
    render(<OAuthSignupPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Create account" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/signup?oauth_error=signup_expired"));
  });

  it.each([
    ["link_from_settings", "An account with this email already exists. Sign in to it, then connect this provider in Account settings."],
    ["identity_in_use", "That account is already connected to another Spark user."],
    ["email_unverified", "Your email with that provider isn't verified."],
  ])("hides the form and shows the message with a link to sign in after a 409 %s", async (code, message) => {
    mockApi({ [GET]: json(pending) });
    oauthSignup.mockResolvedValue({ success: false, status: 409, code, error: "x" });
    render(<OAuthSignupPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByRole("button", { name: "Create account" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Display name")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to sign in" })).toHaveAttribute("href", "/login");
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("keeps the form after a rate-limit answer", async () => {
    mockApi({ [GET]: json(pending) });
    oauthSignup.mockResolvedValue({ success: false, status: 429, code: "", error: "x" });
    render(<OAuthSignupPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts.");
    expect(screen.getByRole("button", { name: "Create account" })).toBeInTheDocument();
  });
});
