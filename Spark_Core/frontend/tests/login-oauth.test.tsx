import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { json, mockApi } from "./account-fixtures";

const router = { replace: vi.fn(), push: vi.fn() };
let query = new URLSearchParams();
const auth = {
  isAuthenticated: false,
  isLoading: false,
  platformRoles: [] as string[],
  user: null,
  login: vi.fn(),
  signup: vi.fn(),
};

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/login",
  useSearchParams: () => query,
}));
vi.mock("../src/app/auth-context", () => ({ useAuth: () => auth }));
vi.mock("../src/app/hero-particles", () => ({ HeroParticles: () => null }));

import LoginPage from "../src/app/login/page";
import SignupPage from "../src/app/signup/page";

const providers = (items: Array<{ id: string; name: string; enabled: boolean }>) => ({ "GET /api/v1/auth/oauth/providers": json({ items }) });
const all = [
  { id: "google", name: "Google", enabled: true },
  { id: "github", name: "GitHub", enabled: true },
];

beforeEach(() => {
  query = new URLSearchParams();
});
afterEach(() => vi.unstubAllGlobals());

describe("login: provider buttons", () => {
  it("links each enabled provider to the start URL with the default destination", async () => {
    mockApi(providers(all));
    render(<LoginPage />);
    const github = await screen.findByRole("link", { name: /GitHub/ });
    expect(github).toHaveAttribute("href", "/api/v1/auth/oauth/github/start?intent=signin&returnTo=%2Fworkspace");
    expect(screen.getByRole("link", { name: /Google/ })).toHaveAttribute("href", "/api/v1/auth/oauth/google/start?intent=signin&returnTo=%2Fworkspace");
  });

  it("passes a safe redirect as returnTo and ignores an off-site one", async () => {
    query = new URLSearchParams({ redirect: "/w/acme/projects?tab=1" });
    mockApi(providers(all));
    const first = render(<LoginPage />);
    expect(await screen.findByRole("link", { name: /GitHub/ })).toHaveAttribute("href", "/api/v1/auth/oauth/github/start?intent=signin&returnTo=%2Fw%2Facme%2Fprojects%3Ftab%3D1");
    first.unmount();

    query = new URLSearchParams({ redirect: "//evil.example/x" });
    render(<LoginPage />);
    expect(await screen.findByRole("link", { name: /GitHub/ })).toHaveAttribute("href", expect.stringContaining("returnTo=%2Fworkspace"));
  });

  it("hides a disabled provider and shows the dev mock as a plain button", async () => {
    mockApi(providers([{ id: "google", name: "Google", enabled: false }, { id: "github", name: "GitHub", enabled: true }, { id: "mock", name: "Mock", enabled: true }]));
    render(<LoginPage />);
    expect(await screen.findByRole("link", { name: /GitHub/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Google/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Mock provider (dev)" })).toHaveAttribute("href", expect.stringContaining("/api/v1/auth/oauth/mock/start?intent=signin"));
  });

  it("shows no provider buttons when the list cannot be loaded", async () => {
    mockApi({});
    render(<LoginPage />);
    await waitFor(() => expect(screen.getByLabelText("Work email")).toBeInTheDocument());
    expect(screen.queryByRole("link", { name: /GitHub|Google/ })).not.toBeInTheDocument();
  });
});

describe("login: oauth_error", () => {
  const copy: Array<[string, string]> = [
    ["cancelled", "Sign-in was cancelled."],
    ["link_from_settings", "An account with this email already exists. Sign in to it, then connect this provider in Account settings."],
    ["rate_limited", "Too many attempts. Wait a few minutes and try again."],
    ["identity_in_use", "That account is already connected to another Spark user."],
    ["account_suspended", "This account is suspended. Contact support if you think this is a mistake."],
    ["state_invalid", "That sign-in link expired or was already used. Try again."],
    ["provider_error", "The provider could not complete sign-in. Try again in a moment."],
    ["email_unverified", "Your email with that provider isn't verified. Verify it there (on GitHub, add a verified primary email), then try again — or sign up with email and password."],
  ];

  it.each(copy)("shows the copy for %s", async (code, message) => {
    query = new URLSearchParams({ oauth_error: code });
    mockApi(providers(all));
    render(<LoginPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
  });

  it("uses generic copy for an unknown code and never echoes it", async () => {
    query = new URLSearchParams({ oauth_error: "<script>x</script>" });
    mockApi(providers(all));
    const { container } = render(<LoginPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Sign-in did not complete. Try again.");
    expect(container.innerHTML).not.toContain("script>x");
  });
});

describe("signup: provider buttons and errors", () => {
  it("offers the same providers and shows the expired sign-up message", async () => {
    query = new URLSearchParams({ oauth_error: "signup_expired" });
    mockApi(providers(all));
    render(<SignupPage />);
    expect(await screen.findByRole("link", { name: /Google/ })).toHaveAttribute("href", "/api/v1/auth/oauth/google/start?intent=signin&returnTo=%2Fworkspace");
    expect(screen.getByRole("alert")).toHaveTextContent("Your sign-up session expired. Start again.");
  });
});
