"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useAuth } from "../auth-context";
import { isInvitationPath, isUnverified, VERIFY_EMAIL_PATH } from "../_lib/email-gate";
import { safeRedirect } from "../safe-redirect";
import { OAuthButtons } from "../_components/oauth-buttons";
import { signInErrorCopy } from "../_lib/oauth";
import { HeroParticles } from "../hero-particles";
import { SparkLogo as SparkMark } from "../brand/spark-logo";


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

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectQuery = safeRedirect(searchParams.get("redirect"));
  const resetNotice = searchParams.get("notice") === "password-reset";
  const oauthMessage = signInErrorCopy(searchParams.get("oauth_error"));

  const { isAuthenticated, user, platformRoles, login, isLoading: authLoading } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // If already authenticated, redirect to appropriate destination
  useEffect(() => {
    if (isAuthenticated && !authLoading) {
      if (isUnverified(user) && !isInvitationPath(redirectQuery)) {
        router.replace(VERIFY_EMAIL_PATH);
        return;
      }
      const userRole = user?.role || "";
      const isPlatformStaff =
        ["super_admin", "platform_admin", "community_moderator", "content_moderator", "campaign_moderator"].includes(userRole) ||
        platformRoles.some((r) =>
          ["super_admin", "platform_admin", "community_moderator", "content_moderator", "campaign_moderator"].includes(r)
        );
      if (redirectQuery) {
        router.replace(redirectQuery);
      } else if (isPlatformStaff) {
        router.replace("/admin");
      } else {
        router.replace("/workspace");
      }
    }
  }, [isAuthenticated, authLoading, platformRoles, user, redirectQuery, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      setError("Please provide both email and password.");
      return;
    }

    setError(null);
    setIsSubmitting(true);

    const result = await login(email, password);
    setIsSubmitting(false);

    if (result.success) {
      if (isUnverified(result.user) && !isInvitationPath(redirectQuery)) {
        router.replace(VERIFY_EMAIL_PATH);
        return;
      }
      if (redirectQuery) {
        router.push(redirectQuery);
        return;
      }
      const userRole = result.user?.role || "";
      const roles = result.platformRoles || [];
      const isPlatformStaff =
        ["super_admin", "platform_admin", "community_moderator", "content_moderator", "campaign_moderator"].includes(userRole) ||
        roles.some((r: string) =>
          ["super_admin", "platform_admin", "community_moderator", "content_moderator", "campaign_moderator"].includes(r)
        );
      if (isPlatformStaff) {
        router.replace("/admin");
      } else {
        router.replace("/workspace");
      }
    } else {
      setError(result.error || "Authentication failed.");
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

        <h1 className="authHeading">Sign in to Spark</h1>
        <p className="authSubheading">
          The calm operating system for startup teams and founder circles.
        </p>

        <OAuthButtons dividerLabel="or continue with email" returnTo={redirectQuery} />

        {resetNotice && !error && !oauthMessage && (
          <div className="authNoticeBanner" role="status">
            <span>Password updated — sign in with your new password.</span>
          </div>
        )}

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

        {/* Login Form */}
        <form onSubmit={handleSubmit} className="authForm" noValidate>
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
                placeholder="founder@startup.io"
                className="authInput"
              />
            </div>
          </div>

          <div className="authField">
            <div className="authLabelRow">
              <label htmlFor="auth-password" className="authLabel">
                Password
              </label>
              <Link href="/forgot-password" className="authForgotLink">
                Forgot password?
              </Link>
            </div>
            <div className="authInputWrapper">
              <LockIcon />
              <input
                id="auth-password"
                type={showPassword ? "text" : "password"}
                required
                autoComplete="current-password"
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
            {isSubmitting ? "Authenticating..." : "Sign in"}
          </button>
        </form>

        <div className="authSwitchNotice">
          <span>Don&apos;t have an account? </span>
          <Link href={`/signup${redirectQuery ? `?redirect=${encodeURIComponent(redirectQuery)}` : ""}`}>
            Create an account
          </Link>
        </div>

        <p className="authTermsNotice">
          By signing in, you agree to Spark’s{" "}
          <Link href="/terms">Terms of Service</Link> and{" "}
          <Link href="/privacy">Privacy Policy</Link>.
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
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
      <LoginForm />
    </Suspense>
  );
}

