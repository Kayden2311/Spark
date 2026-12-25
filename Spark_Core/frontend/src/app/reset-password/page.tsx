"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { USED_LINK, accountApi, linkProblem, passwordProblem, takeFragmentToken } from "../_lib/account";
import { SparkLogo as SparkMark } from "../brand/spark-logo";

type LinkState = { kind: "ready" } | { kind: "blocked"; reason: "expired" | "used" | "missing"; message: string };

// No fragment means the token was already read once (reload, back/forward) or the link was cut short. The link
// itself may still be valid, so do not call it used.
const MISSING_LINK = "Open the link from your email again to choose a new password.";

export default function ResetPasswordPage() {
  const router = useRouter();
  // Read once, then the fragment is removed from the address bar. The token lives only in this ref.
  const token = useRef<string | null>(null);
  const [link, setLink] = useState<LinkState | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (token.current !== null || link !== null) return;
    const found = takeFragmentToken();
    if (found.kind === "token") {
      token.current = found.token;
      queueMicrotask(() => setLink({ kind: "ready" }));
    } else if (found.kind === "none") {
      queueMicrotask(() => setLink({ kind: "blocked", reason: "missing", message: MISSING_LINK }));
    } else {
      queueMicrotask(() => setLink({ kind: "blocked", reason: "used", message: USED_LINK }));
    }
  }, [link]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || !token.current) return;
    const invalid = passwordProblem(password, confirm);
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await accountApi("/password/reset", { body: { token: token.current, password } });
      token.current = null;
      router.replace("/login?notice=password-reset");
    } catch (failure) {
      setSubmitting(false);
      const known = linkProblem(failure);
      if (known) {
        token.current = null;
        setLink({ kind: "blocked", reason: known.kind, message: known.message });
      } else {
        setError(failure instanceof Error ? failure.message : "Something went wrong. Try again.");
      }
    }
  };

  return (
    <div className="authPageRoot">
      <div className="authCardWrapper">
        <Link aria-label="Spark home" className="authBrandLockup" href="/">
          <div className="authBrandBolt"><SparkMark /></div>
          <span className="authBrandName">Spark</span>
        </Link>
        <h1 className="authHeading">Choose a new password</h1>
        {link?.kind === "blocked" ? (
          <>
            <div className="authAlertBanner" role="alert"><span>{link.message}</span></div>
            <div className="authActions">
              <Link className="authSubmitBtn authLinkLike" href="/forgot-password">Request a new link</Link>
            </div>
          </>
        ) : (
          <>
            <p className="authSubheading">Use at least 12 characters. Resetting signs you out everywhere.</p>
            {error && <div className="authAlertBanner" role="alert"><span>{error}</span></div>}
            <form className="authForm" noValidate onSubmit={(event) => void submit(event)}>
              <div className="authField">
                <label className="authLabel" htmlFor="reset-password">New password</label>
                <div className="authInputWrapper">
                  <input autoComplete="new-password" className="authInput" id="reset-password" onChange={(event) => setPassword(event.target.value)} type={showPassword ? "text" : "password"} value={password} />
                  <button aria-label={showPassword ? "Hide password" : "Show password"} className="authTogglePassword" onClick={() => setShowPassword(!showPassword)} type="button">{showPassword ? "Hide" : "Show"}</button>
                </div>
              </div>
              <div className="authField">
                <label className="authLabel" htmlFor="reset-confirm">Confirm new password</label>
                <input autoComplete="new-password" className="authInput" id="reset-confirm" onChange={(event) => setConfirm(event.target.value)} type={showPassword ? "text" : "password"} value={confirm} />
              </div>
              <button className="authSubmitBtn" disabled={submitting || link === null} type="submit">{submitting ? "Updating…" : "Update password"}</button>
            </form>
          </>
        )}
        <div className="authSwitchNotice">
          <Link href="/login">Back to sign in</Link>
        </div>
      </div>
    </div>
  );
}
