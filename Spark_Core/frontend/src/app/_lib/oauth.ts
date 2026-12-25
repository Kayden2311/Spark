"use client";

/** Shared pieces of the Google and GitHub sign-in screens: provider list, start URLs and the fixed error copy. */

import { useEffect, useState } from "react";

import { safeRedirect } from "../safe-redirect";

export interface OAuthProvider {
  id: string;
  name: string;
  enabled: boolean;
}

export const DEFAULT_RETURN_TO = "/workspace";
export const SETTINGS_RETURN_TO = "/settings/account";
export const SIGNUP_EXPIRED_PATH = "/signup?oauth_error=signup_expired";

/** Button and row order; the dev mock provider, when enabled, always comes last. */
const ORDER = ["github", "google", "mock"];

/** The name shown for a provider id. The mock provider is dev-only, so it never claims a brand. */
export function providerName(id: string): string {
  if (id === "github") return "GitHub";
  if (id === "google") return "Google";
  if (id === "mock") return "Mock provider (dev)";
  return id;
}

export function sortProviders<T extends { id: string }>(items: T[]): T[] {
  const rank = (id: string) => {
    const index = ORDER.indexOf(id);
    return index === -1 ? ORDER.length : index;
  };
  return [...items].sort((a, b) => rank(a.id) - rank(b.id));
}

/**
 * Where a provider button goes. This is a top-level navigation (never fetch): the provider answers with redirects.
 * `returnTo` always passes `safeRedirect`, so only a path on this site is ever sent.
 */
export function oauthStartUrl(provider: string, intent: "signin" | "link", returnTo: string | null): string {
  const target = safeRedirect(returnTo) ?? DEFAULT_RETURN_TO;
  return `/api/v1/auth/oauth/${encodeURIComponent(provider)}/start?intent=${intent}&returnTo=${encodeURIComponent(target)}`;
}

/** The enabled providers, or an empty list while loading and when the list cannot be loaded (no buttons then). */
export function useOAuthProviders(): OAuthProvider[] {
  const [items, setItems] = useState<OAuthProvider[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/auth/oauth/providers", { credentials: "include", headers: { Accept: "application/json" }, signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { items?: OAuthProvider[] } | null) => {
        if (!data || !Array.isArray(data.items)) return;
        setItems(sortProviders(data.items.filter((item) => item && item.enabled === true && typeof item.id === "string")));
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return items;
}

const GENERIC = "Sign-in did not complete. Try again.";

const SIGN_IN_ERRORS: Record<string, string> = {
  cancelled: "Sign-in was cancelled.",
  state_invalid: "That sign-in link expired or was already used. Try again.",
  provider_error: "The provider could not complete sign-in. Try again in a moment.",
  email_unverified: "Your email with that provider isn't verified. Verify it there (on GitHub, add a verified primary email), then try again — or sign up with email and password.",
  link_from_settings: "An account with this email already exists. Sign in to it, then connect this provider in Account settings.",
  account_suspended: "This account is suspended. Contact support if you think this is a mistake.",
  identity_in_use: "That account is already connected to another Spark user.",
  rate_limited: "Too many attempts. Wait a few minutes and try again.",
  signup_expired: "Your sign-up session expired. Start again.",
};

const LINK_ERRORS: Record<string, string> = {
  cancelled: SIGN_IN_ERRORS.cancelled,
  provider_error: "The provider could not complete the connection. Try again in a moment.",
  identity_in_use: SIGN_IN_ERRORS.identity_in_use,
  provider_already_linked: "That provider is already connected to your account.",
  email_unverified: "Verify your email before connecting a sign-in provider.",
  state_invalid: "That connection attempt expired or was started from another session. Try again.",
};

function lookup(table: Record<string, string>, code: string | null): string | null {
  if (code === null) return null;
  // Only fixed copy is ever shown: the code itself is never put on the page.
  return Object.hasOwn(table, code) ? table[code] : GENERIC;
}

/** The message for `?oauth_error=` on /login and /signup, or null when there is none. */
export function signInErrorCopy(code: string | null): string | null {
  return lookup(SIGN_IN_ERRORS, code);
}

/** The message for `?oauth_error=` on /settings/account, or null when there is none. */
export function linkErrorCopy(code: string | null): string | null {
  return lookup(LINK_ERRORS, code);
}
