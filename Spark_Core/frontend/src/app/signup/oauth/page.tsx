"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { AccountError, accountApi } from "../../_lib/account";
import { isUnverified, VERIFY_EMAIL_PATH } from "../../_lib/email-gate";
import { DEFAULT_RETURN_TO, SIGNUP_EXPIRED_PATH, providerName, signInErrorCopy } from "../../_lib/oauth";
import { useAuth } from "../../auth-context";
import { safeRedirect } from "../../safe-redirect";
import { HeroParticles } from "../../hero-particles";
import { SparkLogo as SparkMark } from "../../brand/spark-logo";

interface PendingSignup {
  provider: string;
  /** The provider's verified email: an account is only ever created from one. */
  email: string;
  displayName: string;
  avatarUrl: string | null;
  /** Where the person was heading when they signed in (an invitation, for instance). */
  returnTo?: string;
}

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
  const [error, setError] = useState<string | null>(null);
  // Set when the pending sign-up is gone for good (the server burned it): the form is replaced by this message.
  const [closed, setClosed] = useState<string | null>(null);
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

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || !pending) return;
    const name = displayName.trim();
    if (!name) {
      setError("Enter a display name.");
      return;
    }
    setError(null);
    setSubmitting(true);
    const result = await oauthSignup(name);
    setSubmitting(false);
    if (result.success) {
      // An invitation or other page the person came for comes first; the unverified branch is only a safety net.
      router.replace(isUnverified(result.user) ? VERIFY_EMAIL_PATH : (safeRedirect(pending.returnTo ?? null) ?? DEFAULT_RETURN_TO));
      return;
    }
    if (result.status === 410) {
      router.replace(SIGNUP_EXPIRED_PATH);
    } else if (result.status === 409) {
      // Every 409 burns the pending sign-up, so resubmitting could only answer 410: close the form instead.
      const known = result.code === "identity_in_use" || result.code === "email_unverified" ? result.code : "link_from_settings";
      setClosed(signInErrorCopy(known));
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

        {closed && (
          <>
            <div className="authAlertBanner" role="alert">
              <span>{closed}</span>
            </div>
            <div className="authSwitchNotice">
              <Link href="/login">Go to sign in</Link>
            </div>
          </>
        )}

        {pending && !closed && (
          <form className="authForm" noValidate onSubmit={(event) => void submit(event)}>
            <div className="oauthProfile">
              <Avatar name={pending.displayName} url={pending.avatarUrl} />
              <div className="oauthProfileText">
                <span>{providerName(pending.provider)} account</span>
                <strong>
                  {pending.email}
                  <span className="oauthBadge">Verified</span>
                </strong>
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

            <button className="authSubmitBtn" disabled={submitting} type="submit">
              {submitting ? "Creating account..." : "Create account"}
            </button>
          </form>
        )}

        {!closed && (
          <div className="authSwitchNotice">
            <Link href="/signup">Cancel and go back</Link>
          </div>
        )}
      </div>
    </div>
  );
}
