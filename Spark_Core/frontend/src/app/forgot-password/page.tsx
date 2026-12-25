"use client";

import Link from "next/link";
import { useState } from "react";

import { AccountError, accountApi, waitPhrase } from "../_lib/account";

const FORGOT_NEUTRAL = "If an account exists for that email, we sent a reset link.";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const address = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(address)) {
      setError("Enter a valid email address.");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      // Always 202 with the same body, whether or not an account exists.
      await accountApi("/password/forgot", { body: { email: address } });
      setSubmitted(true);
    } catch (failure) {
      if (failure instanceof AccountError && failure.status === 429) setError(`Too many requests. Try again in ${waitPhrase(failure.retryAfter)}.`);
      else setError(failure instanceof Error ? failure.message : "Something went wrong. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="authPageRoot">
      <div className="authCardWrapper">
        <h1 className="authHeading">Reset your password</h1>
        {submitted ? (
          <p className="authSubheading" role="status">{FORGOT_NEUTRAL}</p>
        ) : (
          <>
            <p className="authSubheading">Enter your account email to request a reset link.</p>
            {error && (
              <div className="authAlertBanner" role="alert">
                <span>{error}</span>
              </div>
            )}
            <form onSubmit={(event) => void handleSubmit(event)} className="authForm" noValidate>
              <div className="authField">
                <label htmlFor="reset-email" className="authLabel">Email</label>
                <input
                  id="reset-email"
                  type="email"
                  autoComplete="email"
                  className="authInput"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              <button type="submit" className="authSubmitBtn" disabled={submitting}>{submitting ? "Sending…" : "Send reset link"}</button>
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
