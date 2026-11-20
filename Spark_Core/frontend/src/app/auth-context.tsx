"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";

import { EMAIL_UNVERIFIED_EVENT, SESSION_EXPIRED_EVENT } from "./_lib/http";

const API_BASE = "";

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
  oauthSignup: (displayName: string, email?: string) => Promise<OAuthSignupResult>;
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
  const router = useRouter();

  // Fallback for the /me flag: any API answering 403 `email_unverified` means the person must verify first.
  useEffect(() => {
    const onUnverified = () => {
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
      setUser(null);
      setWorkspaces([]);
      setPlatformRoles([]);
      setIsLoading(false);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/v1/me`, {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      });

      if (res.ok) {
        const data = await res.json();
        const roles = data.platformRoles || data.user?.platformRoles || [];
        const spaces = readWorkspaces(data);
        setUser(data.user);
        setWorkspaces(spaces);
        setPlatformRoles(roles);
      } else {
        setUser(null);
        setWorkspaces([]);
        setPlatformRoles([]);
      }
    } catch {
      setUser(null);
      setWorkspaces([]);
      setPlatformRoles([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let isMounted = true;
    const checkAuth = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/v1/me`, {
          method: "GET",
          credentials: "include",
          headers: { Accept: "application/json" },
        });

        if (!isMounted) return;
        if (res.ok) {
          const data = await res.json();
          const roles = data.platformRoles || data.user?.platformRoles || [];
          const spaces = readWorkspaces(data);
          setUser(data.user);
          setWorkspaces(spaces);
          setPlatformRoles(roles);
        } else {
          setUser(null);
          setWorkspaces([]);
          setPlatformRoles([]);
        }
      } catch {
        if (!isMounted) return;
        setUser(null);
        setWorkspaces([]);
        setPlatformRoles([]);
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };

    void checkAuth();
    return () => {
      isMounted = false;
    };
  }, []);

  const login = async (
    email: string,
    password: string,
  ): Promise<{ success: boolean; error?: string; user?: AuthUser; platformRoles?: string[] }> => {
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
        const data = await res.json();
        const roles = data.platformRoles || data.user?.platformRoles || [];
        const spaces = readWorkspaces(data);
        setUser(data.user);
        setWorkspaces(spaces);
        setPlatformRoles(roles);
        setIsLoading(false);
        return { success: true, user: data.user, platformRoles: roles };
      }

      const errData = await res.json().catch(() => ({}));
      setIsLoading(false);
      return {
        success: false,
        error: errData.detail || errData.title || "Authentication failed. Please check your credentials.",
      };
    } catch {
      setIsLoading(false);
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
        const data = await res.json();
        const spaces = readWorkspaces(data);
        setUser(data.user);
        setWorkspaces(spaces);
        setPlatformRoles([]);
        setIsLoading(false);
        return { success: true, user: data.user };
      }

      const errData = await res.json().catch(() => ({}));
      setIsLoading(false);
      return {
        success: false,
        error: errData.detail || errData.title || "Sign up failed. Please check your details.",
      };
    } catch {
      setIsLoading(false);
      return {
        success: false,
        error: "Unable to connect to authentication server. Please ensure backend is running.",
      };
    }
  };

  const oauthSignup = async (displayName: string, email?: string): Promise<OAuthSignupResult> => {
    try {
      const res = await fetch(`${API_BASE}/api/v1/auth/oauth/signup`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json, application/problem+json" },
        body: JSON.stringify(email === undefined ? { displayName } : { displayName, email }),
      });
      if (res.ok) {
        const data = await res.json();
        // Same state as a password sign-up: a new account has no workspace and no platform roles yet.
        setUser(data.user);
        setWorkspaces(readWorkspaces(data));
        setPlatformRoles([]);
        return { success: true, user: data.user };
      }
      const errData = await res.json().catch(() => ({}));
      return {
        success: false,
        status: res.status,
        code: typeof errData.code === "string" ? errData.code : "",
        error: errData.detail || errData.title || "Sign up failed. Please check your details.",
      };
    } catch {
      return { success: false, status: 0, code: "network_error", error: "Unable to connect to authentication server. Please try again." };
    }
  };

  const logout = async () => {
    setIsLoading(true);
    try {
      await fetch(`${API_BASE}/api/v1/auth/sign-out`, {
        method: "POST",
        credentials: "include",
      });
    } catch {
      // Ignore network failures on logout
    } finally {
      setUser(null);
      setWorkspaces([]);
      setPlatformRoles([]);
      setIsLoading(false);
    }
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
      {children}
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
