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

const pending = { provider: "github", email: "dana@example.com", emailVerified: true, displayName: "Dana Lee", avatarUrl: "https://avatars.example/dana.png" };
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
    expect(oauthSignup).toHaveBeenCalledWith("Dana L.", undefined);
  });

  it("routes an unverified account to /verify-email", async () => {
    mockApi({ [GET]: json({ ...pending, emailVerified: false }) });
    oauthSignup.mockResolvedValue({ success: true, user: { id: "u1", emailVerified: false } });
    render(<OAuthSignupPage />);
    expect(await screen.findByText("Not verified")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/verify-email"));
  });

  it("asks for an email only when the provider gave none, and sends it", async () => {
    mockApi({ [GET]: json({ ...pending, email: null, emailVerified: false }) });
    oauthSignup.mockResolvedValue({ success: true, user: { id: "u1", emailVerified: false } });
    render(<OAuthSignupPage />);
    const email = await screen.findByLabelText("Email");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(oauthSignup).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter your email address.");
    await userEvent.type(email, "dana@work.example");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(oauthSignup).toHaveBeenCalledWith("Dana Lee", "dana@work.example"));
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
    ["email_in_use", "That email already belongs to an account. Use a different email, or sign in and connect this provider."],
    ["link_from_settings", "An account with this email exists. Sign in with your password, then connect it in Account settings."],
    ["identity_in_use", "That account is already connected to another Spark user."],
  ])("shows an inline message for 409 %s", async (code, message) => {
    mockApi({ [GET]: json(pending) });
    oauthSignup.mockResolvedValue({ success: false, status: 409, code, error: "x" });
    render(<OAuthSignupPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(router.replace).not.toHaveBeenCalled();
  });
});
