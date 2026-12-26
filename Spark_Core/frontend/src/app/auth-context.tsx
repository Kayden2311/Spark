"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";

import { EMAIL_UNVERIFIED_EVENT, SESSION_EXPIRED_EVENT } from "./_lib/http";
import { SparkLogo as SparkMark } from "./brand/spark-logo";

const API_BASE = "";

const PROTECTED_PREFIXES = ["/workspace", "/w/", "/onboarding", "/admin", "/settings/", "/schedule", "/notifications"];

function isProtectedPath(pathname: string | null): boolean {
  if (!pathname) return false;
  if (PROTECTED_PREFIXES.some((prefix) => (prefix.endsWith("/") ? pathname.startsWith(prefix) : pathname === prefix || pathname.startsWith(`${prefix}/`)))) {
    return true;
  }
  return /^\/communities\/[^/]+\/(?:manage|request)(?:\/|$)/u.test(pathname);
}

function isValidAuthUser(value: unknown): value is AuthUser {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    value.id.trim().length > 0
  );
}

function readPlatformRoles(data: { platformRoles?: unknown }, user: AuthUser): string[] {
  if ("platformRoles" in data && data.platformRoles !== undefined) {
    return Array.isArray(data.platformRoles) ? data.platformRoles.filter((role): role is string => typeof role === "string") : [];
  }
  if (Array.isArray(user.platformRoles)) return user.platformRoles.filter((role): role is string => typeof role === "string");
  return [];
}

function sessionErrorMessage(status: number | null): string {
  if (status === 429) return "Too many requests right now. Wait a moment and try again.";
  if (status === null) return "Unable to reach Spark. Check your connection and try again.";
  return "Spark could not check your session right now. Try again in a moment.";
}

type MeResult =
  | { kind: "ok"; user: AuthUser; workspaces: AuthWorkspace[]; platformRoles: string[] }
  | { kind: "unauthorized" }
  | { kind: "error"; message: string };

async function fetchMe(): Promise<MeResult> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1/me`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
  } catch {
    return { kind: "error", message: sessionErrorMessage(null) };
  }
  if (res.status === 401) return { kind: "unauthorized" };
  if (!res.ok) return { kind: "error", message: sessionErrorMessage(res.status) };

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return { kind: "error", message: sessionErrorMessage(res.status) };
  }
  if (typeof data !== "object" || data === null) {
    return { kind: "error", message: sessionErrorMessage(res.status) };
  }
  const payload = data as { user?: unknown; workspaces?: unknown; workspace?: unknown; platformRoles?: unknown };
  if (!isValidAuthUser(payload.user)) {
    return { kind: "error", message: sessionErrorMessage(res.status) };
  }
  return {
    kind: "ok",
    user: payload.user,
    workspaces: readWorkspaces(payload),
    platformRoles: readPlatformRoles(payload, payload.user),
  };
}

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  /** False until the primary email is confirmed; the API refuses workspace and member calls until then. */
  emailVerified?: boolean;
  role?: string;
  platformRoles?: string[];
}

export interface AuthWorkspace {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  role: string;
}

export interface AuthContextType {
  user: AuthUser | null;
  workspaces: AuthWorkspace[];
  platformRoles: string[];
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string; user?: AuthUser; platformRoles?: string[] }>;
  /** `invitationToken` is sent only when the sign-up comes from an emailed workspace invitation (it proves the inbox). */
  signup: (displayName: string, email: string, password: string, invitationToken?: string) => Promise<{ success: boolean; error?: string; user?: AuthUser }>;
  /** Confirms a pending Google or GitHub sign-up. `email` is sent only when the provider shared none. */
  oauthSignup: (displayName: string) => Promise<OAuthSignupResult>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

export type OAuthSignupResult =
  | { success: true; user: AuthUser }
  | { success: false; status: number; code: string; error: string };

/**
 * Sessions list every membership in `workspaces`. Sign-up answers `workspace: null, workspaces: []` because a
 * new account has none until onboarding; older single-workspace payloads are still accepted.
 */
function readWorkspaces(data: { workspaces?: unknown; workspace?: unknown }): AuthWorkspace[] {
  if (Array.isArray(data.workspaces)) return data.workspaces as AuthWorkspace[];
  return data.workspace ? [data.workspace as AuthWorkspace] : [];
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [workspaces, setWorkspaces] = useState<AuthWorkspace[]>([]);
  const [platformRoles, setPlatformRoles] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [isRetrying, setIsRetrying] = useState<boolean>(false);
  const hasUserRef = useRef(false);
  const requestSeq = useRef(0);
  const unverifiedSeq = useRef(0);
  const mountedRef = useRef(true);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Fallback for the /me flag: any API answering 403 `email_unverified` means the person must verify first.
  useEffect(() => {
    const onUnverified = () => {
      unverifiedSeq.current += 1;
      setUser((current) => (current ? { ...current, emailVerified: false } : current));
      if (window.location.pathname !== "/verify-email") router.push("/verify-email");
    };
    window.addEventListener(EMAIL_UNVERIFIED_EVENT, onUnverified);
    return () => window.removeEventListener(EMAIL_UNVERIFIED_EVENT, onUnverified);
  }, [router]);

  // Any API answering 401 means the session is gone (revoked elsewhere, expired). Forget the user right away, so
  // /login does not see a stale "authenticated" state and bounce the person back to the page that just failed.
  useEffect(() => {
    const onExpired = () => {
      requestSeq.current += 1;
      hasUserRef.current = false;
      setUser(null);
      setWorkspaces([]);
      setPlatformRoles([]);
      setSessionError(null);
      setIsRetrying(false);
      setIsLoading(false);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  const applyMeResult = useCallback((result: MeResult, startedUnverifiedSeq: number) => {
    if (result.kind === "ok") {
      hasUserRef.current = true;
      const keepUnverified = startedUnverifiedSeq !== unverifiedSeq.current;
      setUser(keepUnverified ? { ...result.user, emailVerified: false } : result.user);
      setWorkspaces(result.workspaces);
      setPlatformRoles(result.platformRoles);
      setSessionError(null);
    } else if (result.kind === "unauthorized") {
      hasUserRef.current = false;
      setUser(null);
      setWorkspaces([]);
      setPlatformRoles([]);
      setSessionError(null);
    } else if (!hasUserRef.current) {
      setSessionError(result.message);
    }
    setIsLoading(false);
    setIsRetrying(false);
  }, []);

  const refreshSession = useCallback(async () => {
    const seq = ++requestSeq.current;
    const seenUnverified = unverifiedSeq.current;
    const result = await fetchMe();
    if (!mountedRef.current || seq !== requestSeq.current) return;
    applyMeResult(result, seenUnverified);
  }, [applyMeResult]);

  useEffect(() => {
    const seq = ++requestSeq.current;
    const seenUnverified = unverifiedSeq.current;
    void fetchMe().then((result) => {
      if (!mountedRef.current || seq !== requestSeq.current) return;
      applyMeResult(result, seenUnverified);
    });
  }, [applyMeResult]);

  const login = async (
    email: string,
    password: string,
  ): Promise<{ success: boolean; error?: string; user?: AuthUser; platformRoles?: string[] }> => {
    const seq = ++requestSeq.current;
    setIsLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/v1/auth/password/sign-in`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, application/problem+json",
        },
        body: JSON.stringify({ email, password }),
      });

      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (typeof data !== "object" || data === null || !isValidAuthUser((data as { user?: unknown }).user)) {
          if (mountedRef.current && seq === requestSeq.current) setIsLoading(false);
          return { success: false, error: "Authentication failed. Please try again." };
        }
        const payload = data as { user: AuthUser; workspaces?: unknown; workspace?: unknown; platformRoles?: unknown };
        const roles = readPlatformRoles(payload, payload.user);
        const spaces = readWorkspaces(payload);
        if (!mountedRef.current || seq !== requestSeq.current) {
          return { success: false, error: "Session changed. Please sign in again." };
        }
        hasUserRef.current = true;
        setUser(payload.user);
        setWorkspaces(spaces);
        setPlatformRoles(roles);
        setSessionError(null);
        setIsRetrying(false);
        setIsLoading(false);
        return { success: true, user: payload.user, platformRoles: roles };
      }

      const errData = await res.json().catch(() => ({}));
      if (mountedRef.current && seq === requestSeq.current) setIsLoading(false);
      return {
        success: false,
        error: errData.detail || errData.title || "Authentication failed. Please check your credentials.",
      };
    } catch {
      if (mountedRef.current && seq === requestSeq.current) setIsLoading(false);
      return {
        success: false,
        error: "Unable to connect to authentication server. Please ensure backend is running.",
      };
    }
  };

  const signup = async (
    displayName: string,
    email: string,
    password: string,
    invitationToken?: string,
  ): Promise<{ success: boolean; error?: string; user?: AuthUser }> => {
    const seq = ++requestSeq.current;
    setIsLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/v1/auth/password/sign-up`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, application/problem+json",
        },
        body: JSON.stringify(invitationToken ? { displayName, email, password, invitationToken } : { displayName, email, password }),
      });

      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (typeof data !== "object" || data === null || !isValidAuthUser((data as { user?: unknown }).user)) {
          if (mountedRef.current && seq === requestSeq.current) setIsLoading(false);
          return { success: false, error: "Sign up failed. Please try again." };
        }
        const payload = data as { user: AuthUser; workspaces?: unknown; workspace?: unknown };
        const spaces = readWorkspaces(payload);
        if (!mountedRef.current || seq !== requestSeq.current) {
          return { success: false, error: "Session changed. Please try again." };
        }
        hasUserRef.current = true;
        setUser(payload.user);
        setWorkspaces(spaces);
        setPlatformRoles([]);
        setSessionError(null);
        setIsRetrying(false);
        setIsLoading(false);
        return { success: true, user: payload.user };
      }

      const errData = await res.json().catch(() => ({}));
      if (mountedRef.current && seq === requestSeq.current) setIsLoading(false);
      return {
        success: false,
        error: errData.detail || errData.title || "Sign up failed. Please check your details.",
      };
    } catch {
      if (mountedRef.current && seq === requestSeq.current) setIsLoading(false);
      return {
        success: false,
        error: "Unable to connect to authentication server. Please ensure backend is running.",
      };
    }
  };

  const oauthSignup = async (displayName: string): Promise<OAuthSignupResult> => {
    const seq = ++requestSeq.current;
    try {
      const res = await fetch(`${API_BASE}/api/v1/auth/oauth/signup`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json, application/problem+json" },
        body: JSON.stringify({ displayName }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (typeof data !== "object" || data === null || !isValidAuthUser((data as { user?: unknown }).user)) {
          if (mountedRef.current && seq === requestSeq.current) setIsLoading(false);
          return { success: false, status: res.status, code: "invalid_response", error: "Sign up failed. Please try again." };
        }
        const payload = data as { user: AuthUser; workspaces?: unknown; workspace?: unknown };
        // Same state as a password sign-up: a new account has no workspace and no platform roles yet.
        if (!mountedRef.current || seq !== requestSeq.current) {
          return { success: false, status: 409, code: "session_changed", error: "Session changed. Please try again." };
        }
        hasUserRef.current = true;
        setUser(payload.user);
        setWorkspaces(readWorkspaces(payload));
        setPlatformRoles([]);
        setSessionError(null);
        setIsRetrying(false);
        setIsLoading(false);
        return { success: true, user: payload.user };
      }
      const errData = await res.json().catch(() => ({}));
      if (mountedRef.current && seq === requestSeq.current) setIsLoading(false);
      return {
        success: false,
        status: res.status,
        code: typeof errData.code === "string" ? errData.code : "",
        error: errData.detail || errData.title || "Sign up failed. Please check your details.",
      };
    } catch {
      if (mountedRef.current && seq === requestSeq.current) setIsLoading(false);
      return { success: false, status: 0, code: "network_error", error: "Unable to connect to authentication server. Please try again." };
    }
  };

  const logout = async () => {
    requestSeq.current += 1;
    setIsLoading(true);
    try {
      await fetch(`${API_BASE}/api/v1/auth/sign-out`, {
        method: "POST",
        credentials: "include",
      });
    } catch {
      // Ignore network failures on logout
    } finally {
      requestSeq.current += 1;
      hasUserRef.current = false;
      setUser(null);
      setWorkspaces([]);
      setPlatformRoles([]);
      setSessionError(null);
      setIsRetrying(false);
      setIsLoading(false);
    }
  };

  const retrySession = () => {
    setIsRetrying(true);
    void refreshSession();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        workspaces,
        platformRoles,
        isAuthenticated: !!user,
        isLoading,
        login,
        signup,
        oauthSignup,
        logout,
        refreshSession,
      }}
    >
      {sessionError && !user && isProtectedPath(pathname) ? (
        <div className="wsSplash">
          <div className="wsSplashInner" role="alert">
            <span className="wsSplashMark"><SparkMark /></span>
            <p>{sessionError}</p>
            <button
              className="sparkPrimary"
              disabled={isRetrying}
              onClick={retrySession}
              type="button"
            >
              {isRetrying ? "Trying again…" : "Try again"}
            </button>
          </div>
        </div>
      ) : (
        children
      )}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
