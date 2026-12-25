import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { json, mockApi } from "./account-fixtures";

type TestUser = { id: string; displayName: string; email: string; avatarUrl: null; emailVerified?: boolean };
const router = { replace: vi.fn(), push: vi.fn() };
const navigation = { pathname: "/w/northstar-labs", params: { slug: "northstar-labs" } as Record<string, string> };
const auth = {
  isAuthenticated: true,
  isLoading: false,
  platformRoles: ["platform_admin"] as string[],
  user: { id: "me", displayName: "Avery Founder", email: "avery@example.com", avatarUrl: null, emailVerified: false } as TestUser,
  workspaces: [{ workspaceId: "w1", workspaceName: "Northstar Labs", workspaceSlug: "northstar-labs", role: "owner" }],
  logout: vi.fn(),
  refreshSession: vi.fn(async () => {}),
};

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => navigation.params,
}));
vi.mock("../src/app/auth-context", () => ({ useAuth: () => auth }));

import AdminLayout from "../src/app/admin/layout";
import OnboardingPage from "../src/app/onboarding/page";
import WorkspaceLayout from "../src/app/w/[slug]/layout";
import WorkspaceResolverPage from "../src/app/workspace/page";
import { EMAIL_UNVERIFIED_EVENT, toApiError } from "../src/app/_lib/http";
import { workspaceApi } from "../src/app/w/_lib/api";

beforeEach(() => {
  auth.isAuthenticated = true;
  auth.isLoading = false;
  auth.user = { id: "me", displayName: "Avery Founder", email: "avery@example.com", avatarUrl: null, emailVerified: false };
  router.replace.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("unverified redirects", () => {
  it("sends an unverified person from a workspace page to /verify-email without loading data", () => {
    const calls = mockApi({});
    render(<WorkspaceLayout><p>Inside</p></WorkspaceLayout>);
    expect(router.replace).toHaveBeenCalledWith("/verify-email");
    expect(screen.queryByText("Inside")).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it("sends an unverified person from /workspace to /verify-email", () => {
    mockApi({});
    render(<WorkspaceResolverPage />);
    expect(router.replace).toHaveBeenCalledWith("/verify-email");
    expect(router.replace).not.toHaveBeenCalledWith("/onboarding");
  });

  it("sends an unverified person from onboarding to /verify-email", () => {
    mockApi({});
    render(<OnboardingPage />);
    expect(router.replace).toHaveBeenCalledWith("/verify-email");
    expect(screen.queryByLabelText(/workspace name/i)).not.toBeInTheDocument();
  });

  it("sends an unverified staff member from the admin console to /verify-email", () => {
    navigation.pathname = "/admin";
    mockApi({});
    render(<AdminLayout><p>Console</p></AdminLayout>);
    expect(router.replace).toHaveBeenCalledWith("/verify-email");
    expect(screen.queryByText("Console")).not.toBeInTheDocument();
  });

  it("lets a verified person through", async () => {
    navigation.pathname = "/w/northstar-labs";
    auth.user = { ...auth.user, emailVerified: true };
    mockApi({ "GET /api/v1/workspaces/by-slug/northstar-labs": json({ id: "w1", slug: "northstar-labs", name: "Northstar Labs", role: "owner", memberCount: 1, version: 1, createdAt: "2026-10-18T10:00:00.000Z" }) });
    render(<WorkspaceLayout><p>Inside</p></WorkspaceLayout>);
    expect(await screen.findByText("Inside")).toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalledWith("/verify-email");
  });

  it("treats a missing emailVerified flag as verified, for older payloads", () => {
    auth.user = { id: "me", displayName: "Avery Founder", email: "avery@example.com", avatarUrl: null };
    auth.workspaces = [];
    mockApi({});
    render(<WorkspaceResolverPage />);
    expect(router.replace).toHaveBeenCalledWith("/onboarding");
  });
});

describe("403 email_unverified fallback", () => {
  it("announces an unverified answer from any API client", async () => {
    const heard = vi.fn();
    window.addEventListener(EMAIL_UNVERIFIED_EVENT, heard);
    await toApiError(new Response(JSON.stringify({ code: "email_unverified" }), { status: 403 }));
    expect(heard).toHaveBeenCalledTimes(1);
    await toApiError(new Response(JSON.stringify({ code: "forbidden" }), { status: 403 }));
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener(EMAIL_UNVERIFIED_EVENT, heard);
  });

  it("is raised by the workspace client", async () => {
    const heard = vi.fn();
    window.addEventListener(EMAIL_UNVERIFIED_EVENT, heard);
    mockApi({ "GET /api/v1/workspaces": json({ code: "email_unverified" }, 403) });
    await expect(workspaceApi("/workspaces")).rejects.toMatchObject({ status: 403, code: "email_unverified" });
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener(EMAIL_UNVERIFIED_EVENT, heard);
  });
});
