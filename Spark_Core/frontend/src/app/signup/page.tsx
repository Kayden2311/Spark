"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useAuth } from "../auth-context";
import { readInviteToken } from "../_lib/account";
import { isInvitationPath, VERIFY_EMAIL_PATH } from "../_lib/email-gate";
import { safeRedirect } from "../safe-redirect";
import { OAuthButtons } from "../_components/oauth-buttons";
import { signInErrorCopy } from "../_lib/oauth";
import { HeroParticles } from "../hero-particles";
import { SparkLogo as SparkMark } from "../brand/spark-logo";


function UserIcon() {
  return (
    <svg className="authInputIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function MailIcon() {
  return (
    <svg className="authInputIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg className="authInputIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

function SignupForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectQuery = safeRedirect(searchParams.get("redirect"));
  const oauthMessage = signInErrorCopy(searchParams.get("oauth_error"));

  const { isAuthenticated, signup, isLoading: authLoading } = useAuth();

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // If already authenticated, redirect to workspace
  useEffect(() => {
    if (isAuthenticated && !authLoading) {
      if (redirectQuery) {
        router.replace(redirectQuery);
      } else {
        router.replace("/workspace");
      }
    }
  }, [isAuthenticated, authLoading, redirectQuery, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName || !email || !password) {
      setError("Please fill in all required fields.");
      return;
    }

    if (password.length < 12) {
      setError("Password must be at least 12 characters.");
      return;
    }

    setError(null);
    setIsSubmitting(true);

    // Only the invitation flow carries the emailed token (kept in session storage by the accept page): it proves
    // the inbox, so the new account starts verified and no confirmation email is sent.
    const fromInvitation = isInvitationPath(redirectQuery);
    const invitationToken = fromInvitation ? readInviteToken() : null;
    const result = await signup(displayName, email, password, invitationToken ?? undefined);
    setIsSubmitting(false);

    if (result.success) {
      // A new account is unverified: it confirms its email first, unless an invitation link proves the inbox.
      router.push(fromInvitation && redirectQuery ? redirectQuery : VERIFY_EMAIL_PATH);
    } else {
      setError(result.error || "Registration failed.");
    }
  };

  return (
    <div className="authPageRoot">
      <HeroParticles />
      <div className="authAmbientGrid" aria-hidden="true" />
      <div className="authHeroGlow1" aria-hidden="true" />
      <div className="authHeroGlow2" aria-hidden="true" />

      <div className="authCardWrapper">
        {/* Brand Lockup */}
        <Link href="/" className="authBrandLockup" aria-label="Spark home">
          <div className="authBrandBolt">
            <SparkMark />
          </div>
          <span className="authBrandName">Spark</span>
        </Link>

        <h1 className="authHeading">Create your account</h1>
        <p className="authSubheading">
          Start building your startup workspace and community today.
        </p>

        <OAuthButtons dividerLabel="or register with email" returnTo={redirectQuery} />

        {/* Error Alert */}
        {(error ?? oauthMessage) && (
          <div className="authAlertBanner" role="alert">
            <svg viewBox="0 0 20 20" fill="currentColor">
              <path
                fillRule="evenodd"
                d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
                clipRule="evenodd"
              />
            </svg>
            <span>{error ?? oauthMessage}</span>
          </div>
        )}

        {/* Signup Form */}
        <form onSubmit={handleSubmit} className="authForm" noValidate>
          <div className="authField">
            <label htmlFor="auth-name" className="authLabel">
              Full name or founder handle
            </label>
            <div className="authInputWrapper">
              <UserIcon />
              <input
                id="auth-name"
                type="text"
                required
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Alex Morgan"
                className="authInput"
              />
            </div>
          </div>

          <div className="authField">
            <label htmlFor="auth-email" className="authLabel">
              Work email
            </label>
            <div className="authInputWrapper">
              <MailIcon />
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex@startup.io"
                className="authInput"
              />
            </div>
          </div>

          <div className="authField">
            <div className="authLabelRow">
              <label htmlFor="auth-password" className="authLabel">
                Password (min 12 characters)
              </label>
            </div>
            <div className="authInputWrapper">
              <LockIcon />
              <input
                id="auth-password"
                type={showPassword ? "text" : "password"}
                required
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="authInput"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="authTogglePassword"
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting || authLoading}
            className="authSubmitBtn"
          >
            {isSubmitting ? "Creating account..." : "Create account"}
          </button>
        </form>

        <div className="authSwitchNotice">
          <span>Already have an account? </span>
          <Link href={`/login${redirectQuery ? `?redirect=${encodeURIComponent(redirectQuery)}` : ""}`}>
            Sign in
          </Link>
        </div>

        <p className="authTermsNotice">
          By signing up, you agree to Spark’s{" "}
          <Link href="/terms">Terms of Service</Link> and{" "}
          <Link href="/privacy">Privacy Policy</Link>.
        </p>
      </div>
    </div>
  );
}

export default function SignupPage() {
  return (
    <Suspense
      fallback={
        <div className="authPageRoot">
          <div className="authCardWrapper" style={{ textAlign: "center", color: "#53627a" }}>
            Loading Spark Auth...
          </div>
        </div>
      }
    >
      <SignupForm />
    </Suspense>
  );
}
