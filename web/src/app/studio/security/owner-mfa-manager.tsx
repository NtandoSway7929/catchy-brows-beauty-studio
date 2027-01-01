"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import {
  getBrokerSession,
  getOwnerMfaStatus,
  signInWithBroker,
  signOutWithBroker,
  type CbbsSession,
  type OwnerMfaStatus,
} from "@/lib/cbbs-api";

export function OwnerAccessManager() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [session, setSession] = useState<CbbsSession | null>(null);
  const [status, setStatus] = useState<OwnerMfaStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const saved = await getBrokerSession();
        if (!active) return;
        if (saved) {
          const owner = await getOwnerMfaStatus();
          if (!owner.is_owner || !owner.access_granted) {
            await signOutWithBroker().catch(() => undefined);
            throw new Error("This account is not assigned as the CBBS owner.");
          }
          if (active) {
            setSession(saved);
            setStatus(owner);
          }
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Owner access could not be checked.");
      } finally {
        if (active) setReady(true);
      }
    })();
    return () => { active = false; };
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const next = await signInWithBroker(email.trim(), password);
      const owner = await getOwnerMfaStatus();
      if (!owner.is_owner || !owner.access_granted) {
        await signOutWithBroker().catch(() => undefined);
        throw new Error("This account is not assigned as the CBBS owner.");
      }
      setSession(next);
      setStatus(owner);
      setPassword("");
      setMessage("Owner access is verified. No authenticator app is required.");
    } catch (cause) {
      setSession(null);
      setStatus(null);
      setPassword("");
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (busy) return;
    setBusy(true);
    try {
      await signOutWithBroker();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign out cleanly.");
    } finally {
      setSession(null);
      setStatus(null);
      setPassword("");
      setBusy(false);
    }
  }

  if (!ready) {
    return <div className="account-panel" role="status">Checking owner access…</div>;
  }

  return (
    <div className="account-shell">
      {session && status?.access_granted ? (
        <section className="account-panel">
          <div className="account-panel-heading">
            <div>
              <p className="eyebrow">Owner account</p>
              <h2>Owner access is active</h2>
              <p>{session.user.email}</p>
            </div>
            <button className="outline-button" type="button" onClick={() => void signOut()} disabled={busy}>
              Sign out
            </button>
          </div>
          <p className="account-muted">
            This account is assigned the CBBS owner role. Sign in with your email and password; no authenticator app or QR setup is needed.
          </p>
          <div className="inline-links">
            <Link className="button" href="/studio">Open studio workspace</Link>
          </div>
        </section>
      ) : (
        <section className="account-panel">
          <p className="eyebrow">Restricted studio access</p>
          <h2>Owner sign in</h2>
          <p className="account-muted">
            Sign in using the assigned CBBS owner email address and password. Only the account with the owner role can access studio operations.
          </p>
          <form className="account-form" onSubmit={signIn}>
            <label className="field-label">Account email
              <input
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label className="field-label">Password
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <button className="button" type="submit" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </section>
      )}
      {message && <p className="account-message" role="status">{message}</p>}
      {error && <p className="account-error" role="alert">{error}</p>}
      <p className="account-footnote">
        Owner-only actions remain protected by the CBBS owner role, authenticated session, server-side checks and database row-level security.
      </p>
    </div>
  );
}
