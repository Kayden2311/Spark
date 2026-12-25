"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";

import { PageTitle, WorkspaceShell } from "../../components";
import { AccountError, accountApi, passwordProblem } from "../../_lib/account";
import { useEmailGate } from "../../_lib/email-gate";
import { SETTINGS_RETURN_TO, linkErrorCopy, oauthStartUrl, providerName, sortProviders, useOAuthProviders } from "../../_lib/oauth";
import { useAuth } from "../../auth-context";
import { messageOf } from "../../w/_lib/api";
import { SettingsNav } from "../_components/settings-nav";

interface DeviceSession {
  id: string;
  createdAt: string;
  lastSeenAt: string | null;
  expiresAt: string;
  method: string;
  device: string | null;
  current: boolean;
}

interface Identity {
  provider: string;
  email: string | null;
  linkedAt: string;
  lastLoginAt: string | null;
}

interface Identities {
  hasPassword: boolean;
  items: Identity[];
}

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium" });
const stamp = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
const devices = (count: number) => `${count} other ${count === 1 ? "device" : "devices"}`;

/** `hasPassword` is null until known; the current-password field stays until the API says there is no password. */
function PasswordCard({ hasPassword, onChanged }: { hasPassword: boolean | null; onChanged: () => void }) {
  const first = hasPassword === false;
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setDone(null);
    const invalid = passwordProblem(next, confirm);
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      // The current password is sent when given. An account without a password (for example one created through a
      // connected account) sets its first one by leaving the field empty; the API decides which case applies.
      const result = await accountApi<{ otherSessionsRevoked?: number }>("/password/change", {
        body: current && !first ? { currentPassword: current, newPassword: next } : { newPassword: next },
      });
      const revoked = result?.otherSessionsRevoked ?? 0;
      setDone(`${first ? "Password set." : "Password changed."} ${revoked > 0 ? `We signed out ${devices(revoked)}.` : "No other devices were signed in."}`);
      setCurrent("");
      setNext("");
      setConfirm("");
      window.dispatchEvent(new Event("spark:sessions-changed"));
      onChanged();
    } catch (failure) {
      if (failure instanceof AccountError && failure.status === 403 && failure.code === "wrong_password") {
        setError(current ? "Current password is incorrect." : "Enter your current password.");
      } else if (failure instanceof AccountError && failure.status === 429) {
        setError("Too many attempts. Wait a few minutes and try again.");
      } else if (failure instanceof AccountError && failure.status === 400) {
        setError("That password was not accepted. Use at least 12 characters.");
      } else {
        setError(messageOf(failure));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="account-password" className="wsCard settingsCard">
      <div>
        <h2 id="account-password">{first ? "Set a password" : "Password"}</h2>
        <p className="wsFieldHint">
          {first
            ? "You sign in with a connected account. A password lets you disconnect it later and sign in without it. Use at least 12 characters."
            : "Changing your password signs you out on your other devices. Use at least 12 characters."}
        </p>
      </div>
      <form className="accountForm" noValidate onSubmit={(event) => void submit(event)}>
        {!first && (
          <div className="wsField">
            <label htmlFor="account-current">Current password</label>
            <input autoComplete="current-password" id="account-current" onChange={(event) => setCurrent(event.target.value)} type="password" value={current} />
            <p className="wsFieldHint">No password yet? Leave this empty to set one.</p>
          </div>
        )}
        <div className="wsField">
          <label htmlFor="account-new">New password</label>
          <input autoComplete="new-password" id="account-new" onChange={(event) => setNext(event.target.value)} type="password" value={next} />
        </div>
        <div className="wsField">
          <label htmlFor="account-confirm">Confirm new password</label>
          <input autoComplete="new-password" id="account-confirm" onChange={(event) => setConfirm(event.target.value)} type="password" value={confirm} />
        </div>
        {error && <p className="wsAlert" role="alert">{error}</p>}
        <div className="settingsActions">
          <button className="sparkPrimary" disabled={saving} type="submit">{saving ? "Saving…" : first ? "Set password" : "Change password"}</button>
          <p aria-live="polite" className="settingsStatus" role="status">{done ?? ""}</p>
        </div>
      </form>
    </section>
  );
}

function SessionsCard({ ready }: { ready: boolean }) {
  const [items, setItems] = useState<DeviceSession[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const again = () => setReload((value) => value + 1);
    window.addEventListener("spark:sessions-changed", again);
    return () => window.removeEventListener("spark:sessions-changed", again);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    accountApi<{ items: DeviceSession[] }>("/sessions", { method: "GET", signal: controller.signal })
      .then((data) => {
        setItems(data.items);
        setLoadError(null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(messageOf(error));
      });
    return () => controller.abort();
  }, [ready, reload]);

  const signOutOne = async (session: DeviceSession) => {
    if (busy) return;
    setBusy(session.id);
    setProblem(null);
    setNotice(null);
    try {
      await accountApi(`/sessions/${encodeURIComponent(session.id)}`, { method: "DELETE" });
      setItems((list) => list && list.filter((item) => item.id !== session.id));
    } catch (error) {
      if (error instanceof AccountError && error.status === 404) setItems((list) => list && list.filter((item) => item.id !== session.id));
      else setProblem(messageOf(error));
    } finally {
      setBusy(null);
    }
  };

  const signOutOthers = async () => {
    if (busy) return;
    setBusy("all");
    setProblem(null);
    setNotice(null);
    try {
      const result = await accountApi<{ revoked?: number }>("/sessions/revoke-others");
      setItems((list) => list && list.filter((item) => item.current));
      setNotice(`Signed out ${devices(result?.revoked ?? 0)}.`);
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(null);
    }
  };

  const others = items?.filter((item) => !item.current).length ?? 0;

  return (
    <section aria-labelledby="account-sessions" className="wsCard settingsCard">
      <div>
        <h2 id="account-sessions">Sessions</h2>
        <p className="wsFieldHint">Devices that are signed in to your account.</p>
      </div>
      {loadError && (
        <div className="notificationState" role="alert">
          <p>{loadError}</p>
          <button className="sparkSecondary" onClick={() => setReload((value) => value + 1)} type="button">Try again</button>
        </div>
      )}
      {!loadError && items === null && <span aria-busy="true" className="vizSkeleton accountSkeleton" role="status"><span className="wsSrOnly">Loading sessions…</span></span>}
      {items && (
        <ul className="accountSessions">
          {items.map((session) => {
            const name = session.device ?? "Unknown device";
            return (
              <li key={session.id}>
                <div className="accountSessionText">
                  <strong>{name}</strong>
                  {session.current && <span className="accountTag">This device</span>}
                  <span className="wsFieldHint">Last active {stamp.format(new Date(session.lastSeenAt ?? session.createdAt))}</span>
                </div>
                {!session.current && (
                  <button aria-label={`Sign out ${name}`} className="sparkSecondary" disabled={busy !== null} onClick={() => void signOutOne(session)} type="button">Sign out</button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {problem && <p className="wsAlert" role="alert">{problem}</p>}
      <div className="settingsActions">
        {others > 0 && <button className="sparkSecondary" disabled={busy !== null} onClick={() => void signOutOthers()} type="button">Sign out all other devices</button>}
        <p aria-live="polite" className="settingsStatus" role="status">{notice ?? ""}</p>
      </div>
    </section>
  );
}

type Banner = { kind: "ok" | "error"; text: string };

function ConnectedAccountsCard({ identities, onChanged }: { identities: Identities | null; onChanged: () => void }) {
  const router = useRouter();
  const params = useSearchParams();
  const providers = useOAuthProviders();
  const [banner, setBanner] = useState<Banner | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // The callback lands here with ?connected=<provider> or ?oauth_error=<code>: show it once, then clean the address.
  const query = params.toString();
  useEffect(() => {
    const found = new URLSearchParams(query);
    const connected = found.get("connected");
    const failure = found.get("oauth_error");
    if (connected === null && failure === null) return;
    // Only fixed copy is shown: the provider id goes through the name lookup and the code through the copy table.
    const next: Banner = connected !== null
      ? { kind: "ok", text: `${["github", "google", "mock"].includes(connected) ? providerName(connected) : "Account"} connected.` }
      : { kind: "error", text: linkErrorCopy(failure) ?? "" };
    queueMicrotask(() => setBanner(next));
    router.replace(SETTINGS_RETURN_TO);
  }, [query, router]);

  const linked = new Map((identities?.items ?? []).map((item) => [item.provider, item]));
  // Every enabled provider, plus any provider that is still linked after it was switched off (so it can be removed).
  const ids = [...providers.map((provider) => provider.id), ...linked.keys()].filter((id, index, all) => all.indexOf(id) === index);
  const enabled = new Set(providers.map((provider) => provider.id));
  const rows = sortProviders(ids.map((id) => ({ id })));

  const disconnect = async (id: string) => {
    if (busy) return;
    const name = providerName(id);
    setBusy(id);
    setBanner(null);
    try {
      await accountApi(`/identities/${encodeURIComponent(id)}`, { method: "DELETE" });
      setBanner({ kind: "ok", text: `${name} disconnected.` });
    } catch (error) {
      if (error instanceof AccountError && error.status === 409 && error.code === "last_sign_in_method") {
        setBanner({ kind: "error", text: "Set a password first, then disconnect." });
      } else if (error instanceof AccountError && error.status === 404) {
        setBanner({ kind: "error", text: `${name} is not connected to your account.` });
      } else {
        setBanner({ kind: "error", text: messageOf(error) });
      }
    } finally {
      setBusy(null);
      onChanged();
    }
  };

  return (
    <section aria-labelledby="account-connected" className="wsCard settingsCard">
      <div>
        <h2 id="account-connected">Connected accounts</h2>
        <p className="wsFieldHint">Sign in with Google or GitHub instead of a password. Connecting never changes your Spark email.</p>
      </div>
      <div aria-live="polite">
        {banner && banner.kind === "ok" && <p className="settingsStatus" role="status">{banner.text}</p>}
        {banner && banner.kind === "error" && <p className="wsAlert" role="alert">{banner.text}</p>}
      </div>
      {identities === null && <span aria-busy="true" className="vizSkeleton accountSkeleton" role="status"><span className="wsSrOnly">Loading connected accounts…</span></span>}
      {identities !== null && (
        <ul className="accountSessions">
          {rows.map(({ id }) => {
            const name = providerName(id);
            const identity = linked.get(id);
            return (
              <li key={id}>
                <div className="accountSessionText">
                  <strong>{name}</strong>
                  {identity ? (
                    <>
                      <span className="accountTag">Connected</span>
                      <span className="wsFieldHint">{identity.email ?? "No email shared"}</span>
                      <span className="wsFieldHint">{identity.lastLoginAt ? `Last used ${day.format(new Date(identity.lastLoginAt))}` : "Not used to sign in yet"}</span>
                    </>
                  ) : (
                    <span className="wsFieldHint">Not connected</span>
                  )}
                </div>
                {identity ? (
                  <button aria-label={`Disconnect ${name}`} className="sparkSecondary" disabled={busy !== null} onClick={() => void disconnect(id)} type="button">Disconnect</button>
                ) : (
                  enabled.has(id) && <a aria-label={`Connect ${name}`} className="sparkSecondary accountLink" href={oauthStartUrl(id, "link", SETTINGS_RETURN_TO)}>Connect</a>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Account() {
  const { isAuthenticated, isLoading } = useAuth();
  const router = useRouter();
  const unverified = useEmailGate();

  const toLogin = useCallback(() => router.replace(`/login?redirect=${encodeURIComponent("/settings/account")}`), [router]);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) toLogin();
  }, [isAuthenticated, isLoading, toLogin]);

  // A 401 anywhere fires SESSION_EXPIRED_EVENT; AuthProvider clears the user and the effect above sends them to sign in.

  const ready = !isLoading && isAuthenticated && !unverified;

  const [identities, setIdentities] = useState<Identities | null>(null);
  const [reloadIdentities, setReloadIdentities] = useState(0);
  const refreshIdentities = useCallback(() => setReloadIdentities((value) => value + 1), []);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    accountApi<Identities>("/identities", { method: "GET", signal: controller.signal })
      .then((data) => setIdentities({ hasPassword: data.hasPassword, items: Array.isArray(data.items) ? data.items : [] }))
      // A failed load keeps the Password card as it was and leaves the connected accounts card empty.
      .catch(() => {
        if (!controller.signal.aborted) setIdentities((current) => current ?? { hasPassword: true, items: [] });
      });
    return () => controller.abort();
  }, [ready, reloadIdentities]);

  return (
    <>
      <PageTitle eyebrow="Settings" title="Account" />
      <SettingsNav current="Account" />
      {ready && (
        <div className="accountStack">
          <PasswordCard hasPassword={identities?.hasPassword ?? null} onChanged={refreshIdentities} />
          <SessionsCard ready={ready} />
          <ConnectedAccountsCard identities={identities} onChanged={refreshIdentities} />
        </div>
      )}
    </>
  );
}

export default function AccountSettingsPage() {
  return (
    <WorkspaceShell current="Settings">
      <Suspense fallback={null}>
        <Account />
      </Suspense>
    </WorkspaceShell>
  );
}
