"use client";

import Link from "next/link";
import { NotificationBacklogPanel } from "./notification-backlog-panel";
import { NotificationChannelReleasePanel } from "./notification-channel-release-panel";
import { FormEvent, useCallback, useEffect, useState } from "react";

type Session = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user?: { id: string; email?: string };
};

type OwnerNotification = {
  notification_id: string;
  event_type: string;
  title: string;
  summary: string;
  severity: "info" | "warning" | "critical";
  created_at: string;
  read_at: string | null;
  queue_status: string;
};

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
    const refreshed = await authRequest("token?grant_type=refresh_token", {
      refresh_token: saved.refresh_token,
    });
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

async function loadNotifications(session: Session, unreadOnly: boolean): Promise<OwnerNotification[]> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_notification_inbox`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_limit: 50, p_unread_only: unreadOnly }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.details || "Could not load studio notifications.");
  }
  return Array.isArray(data) ? data as OwnerNotification[] : [];
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Johannesburg",
  }).format(new Date(value));
}

function relatedHref(eventType: string): string | null {
  if (eventType === "appointment.requested") return "/studio/appointments";
  if (eventType === "event.enquiry_submitted"
      || eventType === "event.quote_accepted"
      || eventType === "event.quote_declined"
      || eventType === "event.booking_confirmed") return "/studio/events";
  if (eventType === "appointment.reschedule_requested") return "/studio/reschedule-requests";
  if (eventType.startsWith("training.enrolment_")) return "/studio/training";
  if (eventType === "studio.daily_summary" || eventType === "studio.weekly_summary") return "/studio";
  return null;
}

export function OwnerNotificationInbox() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [notifications, setNotifications] = useState<OwnerNotification[]>([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refresh = useCallback(async (active: Session, filter = unreadOnly) => {
    await assertOwner(active);
    const rows = await loadNotifications(active, filter);
    setNotifications(rows);
  }, [unreadOnly]);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!configured) {
        setReady(true);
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
    let active = true;
    const poll = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const latest = await currentSession();
        if (!active) return;
        if (!latest) {
          saveSession(null);
          setSession(null);
          setNotifications([]);
          setError("Your studio session has expired. Please sign in again.");
          return;
        }
        await refresh(latest);
        if (active) {
          setSession(latest);
          setError("");
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not refresh studio notifications.");
      }
    };
    const interval = window.setInterval(() => { void poll(); }, 60_000);
    const onFocus = () => { void poll(); };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void poll();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [session, refresh]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (!configured) throw new Error("Studio access is not configured. Contact the site administrator.");
      const result = await authRequest("token?grant_type=password", {
        email: email.trim(),
        password,
      });
      if (!result.access_token || !result.refresh_token) {
        throw new Error("Sign-in did not return a valid session.");
      }
      const next = {
        ...result,
        expires_at: Math.floor(Date.now() / 1000) + Number(result.expires_in || 3600),
      } as Session;
      await assertOwner(next);
      saveSession(next);
      setSession(next);
      setPassword("");
      await refresh(next);
      setMessage("Studio access verified.");
    } catch (cause) {
      saveSession(null);
      setSession(null);
      setNotifications([]);
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function markRead(item: OwnerNotification) {
    if (!session || item.read_at) return;
    setWorkingId(item.notification_id);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_mark_notification_read`, {
        method: "POST",
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_notification_id: item.notification_id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.message || data.details || "Could not mark this notification as read.");
      }
      await refresh(session);
      setMessage("Notification marked as read.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update notification read state.");
    } finally {
      setWorkingId(null);
    }
  }

  async function markAllRead() {
    if (!session) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_mark_all_notifications_read`, {
        method: "POST",
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.message || data?.details || "Could not mark notifications as read.");
      }
      await refresh(session);
      setMessage(`Marked ${Number(data) || 0} notifications as read.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update notification read state.");
    } finally {
      setBusy(false);
    }
  }

  async function changeFilter(next: boolean) {
    if (!session) return;
    setUnreadOnly(next);
    setError("");
    try {
      await refresh(session, next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the inbox filter.");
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
      setNotifications([]);
      setBusy(false);
      setMessage("You have signed out.");
    }
  }

  if (!ready) return <div className="account-panel" aria-live="polite">Checking studio access…</div>;

  return <div className="account-shell owner-notification-shell">
    {!configured && <div className="account-notice" role="status">
      <strong>Studio access is not configured.</strong>
      <p>The GitHub Pages build needs the Supabase project URL and public anon key. Never add a service-role key to this website.</p>
    </div>}
    {session ? <section className="account-panel">
      <div className="account-panel-heading">
        <div>
          <p className="eyebrow">Owner workspace</p>
          <h2>Studio notifications</h2>
          <p>{session.user?.email}</p>
        </div>
        <div className="inline-links">
          <button className="outline-button" type="button" onClick={() => refresh(session)} disabled={busy}>Refresh</button>
          <button className="outline-button" type="button" onClick={signOut} disabled={busy}>Sign out</button>
        </div>
      </div>

      <div className="inline-links">
        <button className="filter-chip" type="button" aria-pressed={!unreadOnly} onClick={() => changeFilter(false)}>All</button>
        <button className="filter-chip" type="button" aria-pressed={unreadOnly} onClick={() => changeFilter(true)}>Unread</button>
        <span className="account-muted">{notifications.length} {unreadOnly ? "unread notifications" : "recent notifications"}</span>
        {!unreadOnly && notifications.some(item => !item.read_at) && (
          <button className="outline-button" type="button" onClick={markAllRead} disabled={busy}>Mark all as read</button>
        )}
      </div>

      {notifications.length ? <div className="account-appointments">
        {notifications.map(item => {
          const href = relatedHref(item.event_type);
          return <article className="account-appointment" key={item.notification_id}>
            <div>
              <span className="account-status">{item.severity === "critical" ? "Urgent" : item.severity === "warning" ? "Needs attention" : "Update"} · {item.read_at ? "Read" : "Unread"}</span>
              <h4>{item.title}</h4>
              <p>{item.summary}</p>
              <p>{formatDate(item.created_at)} · Queue: {item.queue_status}</p>
              {item.read_at && <p>Read {formatDate(item.read_at)}</p>}
              {href && <p><Link href={href}>Open {item.event_type === "appointment.requested" ? "appointment requests" : item.event_type.startsWith("event.") ? "event enquiries and bookings" : item.event_type === "appointment.reschedule_requested" ? "reschedule requests" : item.event_type === "studio.daily_summary" || item.event_type === "studio.weekly_summary" ? "studio overview" : "training management"}</Link></p>}
            </div>
            {!item.read_at && <button className="outline-button" type="button" onClick={() => markRead(item)} disabled={workingId === item.notification_id || busy}>
              {workingId === item.notification_id ? "Saving…" : "Mark as read"}
            </button>}
          </article>;
        })}
      </div> : <div className="empty-state">
        <h2>{unreadOnly ? "You are all caught up" : "No studio notifications yet"}</h2>
        <p>{unreadOnly
          ? "There are no unread internal notifications."
          : "New appointment and operational alerts will appear here when their database events are recorded."}</p>
      </div>}
      <NotificationChannelReleasePanel session={session} />
      <NotificationBacklogPanel session={session} />
    </section> : <section className="account-panel">
      <p className="eyebrow">Restricted studio access</p>
      <h2>Owner sign in</h2>
      <p className="account-muted">Only an account assigned the studio owner role can read or acknowledge internal studio notifications.</p>
      <form className="account-form" onSubmit={signIn}>
        <label className="field-label">Owner email
          <input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} />
        </label>
        <label className="field-label">Password
          <input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />
        </label>
        <button className="button" type="submit" disabled={busy || !configured}>{busy ? "Verifying…" : "Sign in"}</button>
      </form>
    </section>}
    {message && <p className="account-message" role="status">{message}</p>}
    {error && <p className="account-error" role="alert">{error}</p>}
    <p className="account-footnote">This inbox shows internal operational summaries only. Customer contact details and raw notification payloads are not returned to the browser. Read acknowledgements are separate from message delivery status.</p>
  </div>;
}
