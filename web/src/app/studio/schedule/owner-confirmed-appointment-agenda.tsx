"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";

type Session = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user?: { id: string; email?: string };
};

type AgendaAppointment = {
  appointment_id: string;
  scheduled_start_at: string;
  scheduled_end_at: string | null;
  customer_name: string;
  service_summary: string | null;
  location_type: "studio" | "house_call";
  house_call_address: string | null;
  calendar_allocation_status: "reserved" | "missing";
};

const pageSize = 50;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const storageKey = "cbbs.owner.session.v1";
const configured = Boolean(supabaseUrl && anonKey);

function readSession(): Session | null {
  try {
    const value = localStorage.getItem(storageKey);
    return value ? JSON.parse(value) as Session : null;
  } catch {
    return null;
  }
}

function saveSession(session: Session | null) {
  if (session) localStorage.setItem(storageKey, JSON.stringify(session));
  else localStorage.removeItem(storageKey);
}

async function authRequest(path: string, body?: unknown) {
  const response = await fetch(`${supabaseUrl}/auth/v1/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: anonKey },
    body: JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.msg || data.message || data.error_description || data.error || "Authentication request failed.");
  }
  return data;
}

async function currentSession(): Promise<Session | null> {
  const saved = readSession();
  if (!saved) return null;
  if (saved.expires_at && saved.expires_at * 1000 > Date.now() + 60_000) return saved;
  if (!saved.refresh_token) {
    saveSession(null);
    return null;
  }
  try {
    const refreshed = await authRequest("token?grant_type=refresh_token", { refresh_token: saved.refresh_token });
    const next = {
      ...refreshed,
      expires_at: Math.floor(Date.now() / 1000) + Number(refreshed.expires_in || 3600),
    } as Session;
    saveSession(next);
    return next;
  } catch {
    saveSession(null);
    return null;
  }
}

async function assertOwner(session: Session) {
  const query = new URLSearchParams({
    select: "user_id",
    user_id: `eq.${session.user?.id || ""}`,
    role: "eq.owner",
  });
  const response = await fetch(`${supabaseUrl}/rest/v1/user_roles?${query.toString()}`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}` },
  });
  if (!response.ok) throw new Error("Could not verify studio access. Please sign in again.");
  const roles = await response.json().catch(() => []);
  if (!Array.isArray(roles) || roles.length !== 1) {
    throw new Error("This account does not have studio owner access.");
  }
}

async function loadAppointments(session: Session, offset: number): Promise<AgendaAppointment[]> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_upcoming_confirmed_appointments`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_limit: pageSize, p_offset: offset }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.details || "Could not load upcoming appointments.");
  }
  return Array.isArray(data) ? data as AgendaAppointment[] : [];
}

function formatAppointmentDate(start: string, end: string | null) {
  const date = new Intl.DateTimeFormat("en-ZA", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Africa/Johannesburg",
  }).format(new Date(start));
  const startTime = new Intl.DateTimeFormat("en-ZA", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Africa/Johannesburg",
  }).format(new Date(start));
  const endTime = end ? new Intl.DateTimeFormat("en-ZA", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Africa/Johannesburg",
  }).format(new Date(end)) : null;
  return { date, time: endTime ? `${startTime}–${endTime}` : startTime };
}

export function OwnerConfirmedAppointmentAgenda() {
  const [session, setSession] = useState<Session | null>(null);
  const [appointments, setAppointments] = useState<AgendaAppointment[]>([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [ready, setReady] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async (active: Session) => {
    await assertOwner(active);
    const rows = await loadAppointments(active, 0);
    setAppointments(rows);
    setHasMore(rows.length === pageSize);
    setError("");
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!configured) {
        if (active) setReady(true);
        return;
      }
      const saved = await currentSession();
      if (!active) return;
      if (saved) {
        try {
          await refresh(saved);
          if (active) setSession(saved);
        } catch (cause) {
          saveSession(null);
          if (active) setError(cause instanceof Error ? cause.message : "Studio access could not be verified.");
        }
      }
      if (active) setReady(true);
    })();
    return () => { active = false; };
  }, [refresh]);

  useEffect(() => {
    if (!session) return;
    const handleFocus = () => {
      if (document.visibilityState === "visible") {
        void refresh(session).catch(cause => {
          setError(cause instanceof Error ? cause.message : "Could not refresh the appointment agenda.");
        });
      }
    };
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleFocus);
    return () => {
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleFocus);
    };
  }, [session, refresh]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (!configured) throw new Error("Studio access is not configured. Contact the site administrator.");
      const result = await authRequest("token?grant_type=password", { email: email.trim(), password });
      if (!result.access_token || !result.refresh_token) {
        throw new Error("Sign-in did not return a valid session.");
      }
      const next = {
        ...result,
        expires_at: Math.floor(Date.now() / 1000) + Number(result.expires_in || 3600),
      } as Session;
      await assertOwner(next);
      saveSession(next);
      await refresh(next);
      setSession(next);
      setPassword("");
    } catch (cause) {
      saveSession(null);
      setSession(null);
      setAppointments([]);
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function loadMore() {
    if (!session || busy || loadingMore || !hasMore) return;
    setLoadingMore(true);
    setError("");
    try {
      const rows = await loadAppointments(session, appointments.length);
      setAppointments(current => [...current, ...rows]);
      setHasMore(rows.length === pageSize);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load more appointments.");
    } finally {
      setLoadingMore(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      if (session) {
        await fetch(`${supabaseUrl}/auth/v1/logout`, {
          method: "POST",
          headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}` },
        });
      }
    } finally {
      saveSession(null);
      setSession(null);
      setAppointments([]);
      setHasMore(false);
      setBusy(false);
    }
  }

  if (!ready) {
    return <div className="studio-agenda-status" role="status">Checking studio access…</div>;
  }

  if (!configured) {
    return (
      <div className="account-panel studio-agenda-access">
        <h2>Owner access is not configured</h2>
        <p className="account-muted">The required public Supabase connection values are not available in this website build. No appointment data has been requested.</p>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="account-panel studio-agenda-access">
        <p className="eyebrow">Owner access</p>
        <h2>Sign in to view the schedule</h2>
        <p className="account-muted">The confirmed appointment agenda is restricted to the studio owner.</p>
        {error && <p className="account-error" role="alert">{error}</p>}
        <form className="account-form" onSubmit={signIn}>
          <label className="field-label">Email address
            <input type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} required />
          </label>
          <label className="field-label">Password
            <input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required />
          </label>
          <button className="button" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
      </div>
    );
  }

  return (
    <div className="studio-agenda">
      <div className="studio-agenda-controls">
        <p className="studio-agenda-owner">{session.user?.email || "Studio owner"}</p>
        <button className="outline-button" type="button" onClick={signOut} disabled={busy}>Sign out</button>
      </div>
      {error && <p className="account-error" role="alert">{error}</p>}
      {appointments.length === 0 ? (
        <div className="empty-state studio-agenda-empty">
          <h2>No upcoming confirmed appointments</h2>
          <p>Appointments will appear here after the studio confirms a request and assigns its schedule.</p>
          <Link className="outline-button" href="/studio/appointments">Review appointment requests</Link>
        </div>
      ) : (
        <>
          <p className="studio-agenda-count">
            Showing {appointments.length} upcoming confirmed appointment{appointments.length === 1 ? "" : "s"}.
          </p>
          <ol className="studio-agenda-list">
            {appointments.map(item => {
              const formatted = formatAppointmentDate(item.scheduled_start_at, item.scheduled_end_at);
              return (
                <li className="studio-agenda-item" key={item.appointment_id}>
                  <div className="studio-agenda-time">
                    <p>{formatted.date}</p>
                    <strong>{formatted.time}</strong>
                  </div>
                  <div className="studio-agenda-details">
                    <h2>{item.customer_name}</h2>
                    <p>{item.service_summary || "No service snapshot recorded"}</p>
                    <p>{item.location_type === "house_call" ? "House call" : "At the studio"}</p>
                    {item.house_call_address && <p className="studio-agenda-address">{item.house_call_address}</p>}
                    {item.calendar_allocation_status === "missing" && (
                      <p className="studio-agenda-warning" role="status">
                        Calendar reservation missing. Review this booking before relying on the displayed time.
                      </p>
                    )}
                  </div>
                  <Link className="studio-agenda-customer-link" href="/studio/customers">Open customer directory</Link>
                </li>
              );
            })}
          </ol>
          {hasMore && (
            <button className="outline-button studio-agenda-more" type="button" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? "Loading…" : "Load more appointments"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
