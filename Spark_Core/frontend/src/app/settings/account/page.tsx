"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { PageTitle, WorkspaceShell } from "../../components";
import { AccountError, accountApi, passwordProblem } from "../../_lib/account";
import { useEmailGate } from "../../_lib/email-gate";
import { useAuth } from "../../auth-context";
import { SESSION_EXPIRED_EVENT, messageOf } from "../../w/_lib/api";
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

const stamp = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
const devices = (count: number) => `${count} other ${count === 1 ? "device" : "devices"}`;

function PasswordCard() {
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
        body: current ? { currentPassword: current, newPassword: next } : { newPassword: next },
      });
      const revoked = result?.otherSessionsRevoked ?? 0;
      setDone(`Password changed. ${revoked > 0 ? `We signed out ${devices(revoked)}.` : "No other devices were signed in."}`);
      setCurrent("");
      setNext("");
      setConfirm("");
      window.dispatchEvent(new Event("spark:sessions-changed"));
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
        <h2 id="account-password">Password</h2>
        <p className="wsFieldHint">Changing your password signs you out on your other devices. Use at least 12 characters.</p>
      </div>
      <form className="accountForm" noValidate onSubmit={(event) => void submit(event)}>
        <div className="wsField">
          <label htmlFor="account-current">Current password</label>
          <input autoComplete="current-password" id="account-current" onChange={(event) => setCurrent(event.target.value)} type="password" value={current} />
          <p className="wsFieldHint">No password yet? Leave this empty to set one.</p>
        </div>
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
          <button className="sparkPrimary" disabled={saving} type="submit">{saving ? "Saving…" : "Change password"}</button>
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

function ConnectedAccountsCard() {
  // Filled in by the OAuth work (A2); the card reserves its place in the page.
  return (
    <section aria-labelledby="account-connected" className="wsCard settingsCard">
      <div>
        <h2 id="account-connected">Connected accounts</h2>
        <p className="wsFieldHint">Google and GitHub sign-in will appear here.</p>
      </div>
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

  useEffect(() => {
    window.addEventListener(SESSION_EXPIRED_EVENT, toLogin);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, toLogin);
  }, [toLogin]);

  const ready = !isLoading && isAuthenticated && !unverified;

  return (
    <>
      <PageTitle eyebrow="Settings" title="Account" />
      <SettingsNav current="Account" />
      {ready && (
        <div className="accountStack">
          <PasswordCard />
          <SessionsCard ready={ready} />
          <ConnectedAccountsCard />
        </div>
      )}
    </>
  );
}

export default function AccountSettingsPage() {
  return (
    <WorkspaceShell current="Settings">
      <Account />
    </WorkspaceShell>
  );
}
