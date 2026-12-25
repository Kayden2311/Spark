"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { AccountError, USED_LINK, accountApi, linkProblem, takeFragmentToken, waitPhrase } from "../_lib/account";
import { isUnverified } from "../_lib/email-gate";
import { useAuth } from "../auth-context";
import { SparkLogo as SparkMark } from "../brand/spark-logo";

type Confirm = { kind: "idle" } | { kind: "working" } | { kind: "done" } | { kind: "failed"; reason: "expired" | "used" | "retry"; message: string };

export default function VerifyEmailPage() {
  const router = useRouter();
  const { isAuthenticated, isLoading, user, logout, refreshSession } = useAuth();
  const [confirm, setConfirm] = useState<Confirm>({ kind: "idle" });
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const started = useRef(false);
  // Kept only in memory (the fragment is already gone from the address bar) so a transient failure can be retried.
  const token = useRef<string | null>(null);

  const confirmToken = useCallback((value: string) => {
    setConfirm({ kind: "working" });
    accountApi("/email-verification/confirm", { body: { token: value } })
      .then(async () => {
        token.current = null;
        setConfirm({ kind: "done" });
        await refreshSession();
      })
      .catch((error: unknown) => {
        const known = linkProblem(error);
        if (known) {
          token.current = null;
          setConfirm({ kind: "failed", reason: known.kind, message: known.message });
        } else if (error instanceof AccountError && error.status === 429) {
          setConfirm({ kind: "failed", reason: "retry", message: `Too many attempts. Try again in ${waitPhrase(error.retryAfter)}.` });
        } else {
          setConfirm({ kind: "failed", reason: "retry", message: error instanceof Error ? error.message : "Something went wrong. Try again." });
        }
      });
  }, [refreshSession]);

  // The emailed link carries the token in the fragment. It is read once, removed from the address bar, and kept
  // only in this closure: it is never rendered or logged.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const found = takeFragmentToken();
    if (found.kind === "none") return;
    if (found.kind === "invalid") {
      queueMicrotask(() => setConfirm({ kind: "failed", reason: "used", message: USED_LINK }));
      return;
    }
    token.current = found.token;
    queueMicrotask(() => confirmToken(found.token));
  }, [confirmToken]);

  const verified = isAuthenticated && !isUnverified(user);
  // Someone who is already verified has nothing to do here, unless they just confirmed and are looking at the result.
  useEffect(() => {
    if (!isLoading && verified && confirm.kind === "idle") router.replace("/workspace");
  }, [confirm.kind, isLoading, router, verified]);

  const resend = async () => {
    if (sending) return;
    setSending(true);
    setNotice(null);
    setProblem(null);
    try {
      const result = await accountApi<{ status?: string }>("/email-verification");
      if (result?.status === "verified") {
        await refreshSession();
      } else {
        setNotice(`We sent a new link to ${user?.email ?? "your email"}.`);
      }
    } catch (error) {
      if (error instanceof AccountError && error.status === 429) setProblem(`Too many emails requested. Try again in ${waitPhrase(error.retryAfter)}.`);
      else if (error instanceof AccountError && error.status === 401) setProblem("Your session has ended. Sign in again to continue.");
      else setProblem(error instanceof Error ? error.message : "Something went wrong. Try again.");
    } finally {
      setSending(false);
    }
  };

  const signOut = async () => {
    await logout();
    router.replace("/login");
  };

  const resendButton = (
    <button className="authSubmitBtn" disabled={sending} onClick={() => void resend()} type="button">
      {sending ? "Sending…" : "Resend email"}
    </button>
  );
  const feedback = (
    <>
      {notice && <div className="authNoticeBanner" role="status">{notice}</div>}
      {problem && <div className="authAlertBanner" role="alert"><span>{problem}</span></div>}
    </>
  );

  let body;
  if (confirm.kind === "working") {
    body = (
      <>
        <h1 className="authHeading">Confirming your email…</h1>
        <p aria-busy="true" className="authSubheading" role="status">One moment.</p>
      </>
    );
  } else if (confirm.kind === "done") {
    body = (
      <>
        <h1 className="authHeading">Email confirmed</h1>
        <p className="authSubheading" role="status">Thanks. Your email address is verified.</p>
        <div className="authActions">
          <Link className="authSubmitBtn authLinkLike" href={isAuthenticated ? "/workspace" : "/login"}>Continue</Link>
        </div>
      </>
    );
  } else if (confirm.kind === "failed") {
    body = (
      <>
        <h1 className="authHeading">{confirm.reason === "expired" ? "Link expired" : confirm.reason === "retry" ? "Something went wrong" : "Link not valid"}</h1>
        <div className="authAlertBanner" role="alert"><span>{confirm.message}</span></div>
        {feedback}
        <div className="authActions">
          {confirm.reason === "retry" ? (
            <button className="authSubmitBtn" onClick={() => token.current && confirmToken(token.current)} type="button">Try again</button>
          ) : isAuthenticated && isUnverified(user) ? resendButton : isAuthenticated ? (
            <Link className="authSubmitBtn authLinkLike" href="/workspace">Continue</Link>
          ) : <Link className="authSubmitBtn authLinkLike" href={`/login?redirect=${encodeURIComponent("/verify-email")}`}>Sign in to request a new link</Link>}
        </div>
      </>
    );
  } else if (isLoading) {
    body = <p aria-busy="true" className="authSubheading" role="status">Loading…</p>;
  } else if (!isAuthenticated) {
    body = (
      <>
        <h1 className="authHeading">Verify your email</h1>
        <p className="authSubheading">Sign in to confirm your email address or to request a new link.</p>
        <div className="authActions">
          <Link className="authSubmitBtn authLinkLike" href={`/login?redirect=${encodeURIComponent("/verify-email")}`}>Sign in</Link>
        </div>
      </>
    );
  } else if (verified) {
    body = <p aria-busy="true" className="authSubheading" role="status">Opening your workspace…</p>;
  } else {
    body = (
      <>
        <h1 className="authHeading">Check your inbox</h1>
        <p className="authSubheading">
          To continue, confirm <strong>{user?.email}</strong> with the link in our email. If you have not received one, choose Resend email. A link works for 24 hours.
        </p>
        {feedback}
        <div className="authActions">
          {resendButton}
          <p className="authSwitchNotice">
            Wrong email? <button className="authLinkBtn" onClick={() => void signOut()} type="button">Sign out</button>
          </p>
        </div>
      </>
    );
  }

  return (
    <div className="authPageRoot">
      <div className="authCardWrapper">
        <Link aria-label="Spark home" className="authBrandLockup" href="/">
          <div className="authBrandBolt"><SparkMark /></div>
          <span className="authBrandName">Spark</span>
        </Link>
        {body}
      </div>
    </div>
  );
}
