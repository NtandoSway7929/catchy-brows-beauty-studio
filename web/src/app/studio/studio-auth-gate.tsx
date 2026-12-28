"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ReactNode, useEffect, useState } from "react";

type Session = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user?: { id: string; email?: string };
};

type MfaStatus = {
  is_owner: boolean;
  current_aal: string;
  required_aal: string;
  access_granted: boolean;
};

type GateState =
  | { phase: "checking"; path: string }
  | { phase: "allowed"; path: string }
  | { phase: "sign-in"; path: string }
  | { phase: "blocked"; path: string; status: MfaStatus }
  | { phase: "unavailable"; path: string; message: string };

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const storageKey = "cbbs.owner.session.v1";

function normalisePath(path: string) {
  return path.replace(/\/+$/, "") || "/";
}

function readStoredSession(): Session | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Session>;
    if (typeof value.access_token !== "string" || typeof value.refresh_token !== "string") {
      window.localStorage.removeItem(storageKey);
      return null;
    }
    return value as Session;
  } catch {
    return null;
  }
}

function saveSession(session: Session) {
  window.localStorage.setItem(storageKey, JSON.stringify(session));
}

function clearSession() {
  window.localStorage.removeItem(storageKey);
}

async function getCurrentSession(): Promise<Session | null> {
  const saved = readStoredSession();
  if (!saved) return null;

  if (!saved.expires_at || saved.expires_at * 1000 > Date.now() + 60_000) {
    return saved;
  }

  const response = await fetch(supabaseUrl + "/auth/v1/token?grant_type=refresh_token", {
    method: "POST",
    headers: {
      apikey: anonKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ refresh_token: saved.refresh_token }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || typeof data.access_token !== "string" || typeof data.refresh_token !== "string") {
    clearSession();
    return null;
  }

  const refreshed: Session = {
    ...saved,
    ...data,
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600),
    user: data.user ?? saved.user,
  };
  saveSession(refreshed);
  return refreshed;
}

async function readOwnerMfaStatus(session: Session): Promise<MfaStatus> {
  const response = await fetch(supabaseUrl + "/rest/v1/rpc/cbbs_owner_mfa_status", {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: "Bearer " + session.access_token,
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) clearSession();
    throw new Error("The studio could not verify your MFA status. Please use Studio security and sign in again.");
  }
  if (
    !data || typeof data.is_owner !== "boolean"
    || typeof data.current_aal !== "string"
    || typeof data.required_aal !== "string"
    || typeof data.access_granted !== "boolean"
  ) {
    throw new Error("The studio returned an invalid MFA status response.");
  }
  return data as MfaStatus;
}

export function StudioAuthGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const path = normalisePath(pathname);
  const securityPath = path === "/studio/security";
  const [state, setState] = useState<GateState>({ phase: "checking", path: "" });

  useEffect(() => {
    let active = true;
    (async () => {
      await Promise.resolve();
      if (!active || securityPath) return;

      setState({ phase: "checking", path });
      if (!supabaseUrl || !anonKey) {
        setState({
          phase: "unavailable",
          path,
          message: "Studio authentication is not configured for this website build.",
        });
        return;
      }

      try {
        const session = await getCurrentSession();
        if (!active) return;
        if (!session) {
          setState({ phase: "sign-in", path });
          return;
        }

        const status = await readOwnerMfaStatus(session);
        if (!active) return;
        if (status.is_owner && status.access_granted && status.current_aal === "aal2") {
          setState({ phase: "allowed", path });
        } else {
          setState({ phase: "blocked", path, status });
        }
      } catch (cause) {
        if (!active) return;
        setState({
          phase: "unavailable",
          path,
          message: cause instanceof Error
            ? cause.message
            : "Studio access could not be verified. Administrative workspaces remain blocked.",
        });
      }
    })();

    return () => { active = false; };
  }, [path, securityPath]);

  if (securityPath) return <>{children}</>;

  if (state.path !== path || state.phase === "checking") {
    return <div className="account-shell"><section className="account-panel" role="status">Verifying studio owner access…</section></div>;
  }

  if (state.phase === "allowed") return <>{children}</>;

  if (state.phase === "sign-in") {
    return <div className="account-shell">
      <section className="account-panel">
        <p className="eyebrow">Restricted studio access</p>
        <h2>Owner sign-in required</h2>
        <p className="account-muted">Sign in through Studio security and complete authenticator verification before opening appointment, customer, calendar, training or notification workspaces.</p>
        <div className="inline-links">
          <Link className="button" href="/studio/security">Open Studio security</Link>
        </div>
      </section>
    </div>;
  }

  if (state.phase === "blocked") {
    const { status } = state;
    const title = !status.is_owner
      ? "Owner role not assigned"
      : status.current_aal === "aal2"
        ? "Owner access could not be confirmed"
        : "Authenticator verification required";
    const description = !status.is_owner
      ? "This account does not currently have the studio owner role. An authorised administrator must assign it separately; signing in or enrolling an authenticator does not grant owner privileges."
      : "Your password sign-in is not enough to open studio operations. Verify your authenticator in Studio security first. The database will continue blocking owner data until the session reaches AAL2.";
    return <div className="account-shell">
      <section className="account-panel">
        <p className="eyebrow">Restricted studio access</p>
        <h2>{title}</h2>
        <p className="account-muted">{description}</p>
        <p className="account-footnote">Current session: {status.current_aal.toUpperCase()} · Required: {status.required_aal.toUpperCase()}</p>
        <div className="inline-links">
          <Link className="button" href="/studio/security">Continue to Studio security</Link>
          <Link className="outline-button" href="/">Return to website</Link>
        </div>
      </section>
    </div>;
  }

  return <div className="account-shell">
    <section className="account-panel" role="alert">
      <p className="eyebrow">Restricted studio access</p>
      <h2>Access check unavailable</h2>
      <p className="account-muted">{state.message}</p>
      <p className="account-footnote">No administrative workspace content was loaded. The access check must succeed before the studio can be used.</p>
      <div className="inline-links">
        <Link className="button" href="/studio/security">Open Studio security</Link>
        <Link className="outline-button" href="/">Return to website</Link>
      </div>
    </section>
  </div>;
}
