"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { AccountError, accountApi } from "../../_lib/account";
import { isUnverified, VERIFY_EMAIL_PATH } from "../../_lib/email-gate";
import { DEFAULT_RETURN_TO, SIGNUP_EXPIRED_PATH, providerName, signInErrorCopy } from "../../_lib/oauth";
import { useAuth } from "../../auth-context";
import { HeroParticles } from "../../hero-particles";
import { SparkLogo as SparkMark } from "../../brand/spark-logo";

interface PendingSignup {
  provider: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string;
  avatarUrl: string | null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function Avatar({ url, name }: { url: string | null; name: string }) {
  if (url && url.startsWith("https://")) {
    // A provider-hosted picture: sent without a referrer, and plain <img> because next/image would need every host allow-listed.
    // eslint-disable-next-line @next/next/no-img-element
    return <img alt="" className="oauthAvatar" height={48} referrerPolicy="no-referrer" src={url} width={48} />;
  }
  return <span aria-hidden="true" className="oauthAvatar oauthAvatarFallback">{(name.trim()[0] ?? "?").toUpperCase()}</span>;
}

export default function OAuthSignupPage() {
  const router = useRouter();
  const { oauthSignup } = useAuth();
  const [pending, setPending] = useState<PendingSignup | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    accountApi<PendingSignup>("/oauth/signup", { method: "GET", signal: controller.signal })
      .then((data) => {
        setPending(data);
        setDisplayName(data.displayName ?? "");
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof AccountError && failure.status === 410) router.replace(SIGNUP_EXPIRED_PATH);
        else setLoadError("We could not load your sign-up. Try again.");
      });
    return () => controller.abort();
  }, [router]);

  const needsEmail = pending !== null && !pending.email;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || !pending) return;
    const name = displayName.trim();
    if (!name) {
      setError("Enter a display name.");
      return;
    }
    const typed = email.trim();
    if (needsEmail && !typed) {
      setError("Enter your email address.");
      return;
    }
    if (needsEmail && !EMAIL_PATTERN.test(typed)) {
      setError("Enter a valid email address.");
      return;
    }
    setError(null);
    setSubmitting(true);
    const result = await oauthSignup(name, needsEmail ? typed : undefined);
    setSubmitting(false);
    if (result.success) {
      router.replace(isUnverified(result.user) ? VERIFY_EMAIL_PATH : DEFAULT_RETURN_TO);
      return;
    }
    if (result.status === 410) {
      router.replace(SIGNUP_EXPIRED_PATH);
    } else if (result.status === 409 && result.code === "email_in_use") {
      setError("That email already belongs to an account. Use a different email, or sign in and connect this provider.");
    } else if (result.status === 409) {
      setError(signInErrorCopy(result.code === "identity_in_use" ? "identity_in_use" : "link_from_settings"));
    } else if (result.status === 429) {
      setError("Too many attempts. Wait a few minutes and try again.");
    } else {
      setError(result.error);
    }
  };

  return (
    <div className="authPageRoot">
      <HeroParticles />
      <div aria-hidden="true" className="authAmbientGrid" />
      <div aria-hidden="true" className="authHeroGlow1" />
      <div aria-hidden="true" className="authHeroGlow2" />

      <div className="authCardWrapper">
        <Link aria-label="Spark home" className="authBrandLockup" href="/">
          <div className="authBrandBolt">
            <SparkMark />
          </div>
          <span className="authBrandName">Spark</span>
        </Link>

        <h1 className="authHeading">Confirm your profile</h1>
        <p className="authSubheading">
          {pending ? `Create your Spark account with ${providerName(pending.provider)}.` : "Create your Spark account."}
        </p>

        {loadError && (
          <div className="authAlertBanner" role="alert">
            <span>{loadError}</span>
          </div>
        )}
        {!pending && !loadError && <p aria-busy="true" className="authSubheading" role="status">Loading your profile…</p>}

        {pending && (
          <form className="authForm" noValidate onSubmit={(event) => void submit(event)}>
            <div className="oauthProfile">
              <Avatar name={pending.displayName} url={pending.avatarUrl} />
              <div className="oauthProfileText">
                <span>{providerName(pending.provider)} account</span>
                {pending.email ? (
                  <strong>
                    {pending.email}
                    <span className={pending.emailVerified ? "oauthBadge" : "oauthBadge oauthBadgeWarn"}>
                      {pending.emailVerified ? "Verified" : "Not verified"}
                    </span>
                  </strong>
                ) : (
                  <span>No email shared by the provider</span>
                )}
              </div>
            </div>

            <div aria-live="polite">
              {error && (
                <div className="authAlertBanner" role="alert">
                  <span>{error}</span>
                </div>
              )}
            </div>

            <div className="authField">
              <label className="authLabel" htmlFor="oauth-name">Display name</label>
              <div className="authInputWrapper">
                <input
                  autoComplete="name"
                  className="authInput authInputPlain"
                  id="oauth-name"
                  maxLength={100}
                  onChange={(event) => setDisplayName(event.target.value)}
                  required
                  type="text"
                  value={displayName}
                />
              </div>
            </div>

            {needsEmail && (
              <div className="authField">
                <label className="authLabel" htmlFor="oauth-email">Email</label>
                <div className="authInputWrapper">
                  <input
                    autoComplete="email"
                    className="authInput authInputPlain"
                    id="oauth-email"
                    onChange={(event) => setEmail(event.target.value)}
                    required
                      type="email"
                    value={email}
                  />
                </div>
              </div>
            )}

            {!pending.emailVerified && (
              <p className="authTermsNotice">We will email you a link to confirm this address before you can use your workspace.</p>
            )}

            <button className="authSubmitBtn" disabled={submitting} type="submit">
              {submitting ? "Creating account..." : "Create account"}
            </button>
          </form>
        )}

        <div className="authSwitchNotice">
          <Link href="/signup">Cancel and go back</Link>
        </div>
      </div>
    </div>
  );
}
