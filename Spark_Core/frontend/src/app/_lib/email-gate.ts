"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { useAuth } from "../auth-context";

export const VERIFY_EMAIL_PATH = "/verify-email";

/**
 * True when the signed-in person has not confirmed their email. A missing flag counts as verified, so older
 * session payloads keep working; the API itself answers 403 `email_unverified` for anyone it considers unverified.
 */
export function isUnverified(user: { emailVerified?: boolean } | null | undefined): boolean {
  return user?.emailVerified === false;
}

/** An invitation link proves the inbox itself, so unverified people may go straight to it. */
export function isInvitationPath(path: string | null): boolean {
  return path !== null && path.split(/[?#]/u)[0] === "/invitations/accept";
}

/** Sends an unverified person to /verify-email. Returns true while they should see nothing but a splash. */
export function useEmailGate(): boolean {
  const { isAuthenticated, isLoading, user } = useAuth();
  const router = useRouter();
  const blocked = !isLoading && isAuthenticated && isUnverified(user);
  useEffect(() => {
    if (blocked) router.replace(VERIFY_EMAIL_PATH);
  }, [blocked, router]);
  return blocked;
}
