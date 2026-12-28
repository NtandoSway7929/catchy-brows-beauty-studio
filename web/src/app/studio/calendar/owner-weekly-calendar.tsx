"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";

type Session = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user?: { id: string; email?: string };
};

type CalendarItem = {
  calendar_item_id: string;
  item_type: "appointment" | "training" | "event" | "blocked";
  starts_at: string;
  ends_at: string | null;
  title: string;
  detail: string | null;
  calendar_allocation_status: "reserved" | "missing" | "not_applicable";
};

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const storageKey = "cbbs.owner.session.v1";
const configured = Boolean(supabaseUrl && anonKey);
const businessTimeZone = "Africa/Johannesburg";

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
  const response = await fetch(supabaseUrl + "/auth/v1/" + path, {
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
    user_id: "eq." + (session.user?.id || ""),
    role: "eq.owner",
  });
  const response = await fetch(supabaseUrl + "/rest/v1/user_roles?" + query.toString(), {
    headers: { apikey: anonKey, Authorization: "Bearer " + session.access_token },
  });
  if (!response.ok) throw new Error("Could not verify studio access. Please sign in again.");
  const roles = await response.json().catch(() => []);
  if (!Array.isArray(roles) || roles.length !== 1) {
    throw new Error("This account does not have studio owner access.");
  }
}

async function requestCalendarWeek(session: Session, weekStart: string) {
  let activeSession = session;
  const request = async (active: Session) => fetch(supabaseUrl + "/rest/v1/rpc/cbbs_owner_week_calendar", {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: "Bearer " + active.access_token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_week_start: weekStart }),
  });

  let response = await request(activeSession);
  if (response.status === 401 && activeSession.refresh_token) {
    const refreshed = await authRequest("token?grant_type=refresh_token", {
      refresh_token: activeSession.refresh_token,
    });
    activeSession = {
      ...refreshed,
      expires_at: Math.floor(Date.now() / 1000) + Number(refreshed.expires_in || 3600),
    } as Session;
    saveSession(activeSession);
    response = await request(activeSession);
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.details || "Could not load the studio calendar.");
  }
  return {
    session: activeSession,
    items: Array.isArray(data) ? data as CalendarItem[] : [],
  };
}

function dateKeyInStudio(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: businessTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return value("year") + "-" + value("month") + "-" + value("day");
}

function mondayForDate(dateKey: string) {
  const date = new Date(dateKey + "T00:00:00.000Z");
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - day + 1);
  return date.toISOString().slice(0, 10);
}

function currentWeekStart() {
  return mondayForDate(dateKeyInStudio(new Date()));
}

function shiftWeek(dateKey: string, weeks: number) {
  const date = new Date(dateKey + "T00:00:00.000Z");
  date.setUTCDate(date.getUTCDate() + weeks * 7);
  return date.toISOString().slice(0, 10);
}

function weekDays(weekStart: string) {
  const start = new Date(weekStart + "T00:00:00.000Z");
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start.getTime() + index * 86_400_000);
    return date.toISOString().slice(0, 10);
  });
}

function dateAtStudioNoon(dateKey: string) {
  return new Date(dateKey + "T12:00:00+02:00");
}

function formatDayHeading(dateKey: string) {
  return new Intl.DateTimeFormat("en-ZA", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: businessTimeZone,
  }).format(dateAtStudioNoon(dateKey));
}

function formatWeekRange(weekStart: string) {
  const days = weekDays(weekStart);
  const options: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    timeZone: businessTimeZone,
  };
  const format = new Intl.DateTimeFormat("en-ZA", options);
  return format.format(dateAtStudioNoon(days[0])) + " – " + format.format(dateAtStudioNoon(days[6]));
}

function formatTimeRange(item: CalendarItem, weekStart: string) {
  const start = new Date(item.starts_at);
  const startTime = new Intl.DateTimeFormat("en-ZA", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: businessTimeZone,
  }).format(start);

  if (!item.ends_at) return startTime + " · End time not recorded";

  const end = new Date(item.ends_at);
  const endTime = new Intl.DateTimeFormat("en-ZA", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: businessTimeZone,
  }).format(end);
  const startDate = dateKeyInStudio(start);
  const endDate = dateKeyInStudio(end);

  if (startDate !== endDate) {
    const dateFormatter = new Intl.DateTimeFormat("en-ZA", {
      day: "numeric",
      month: "short",
      timeZone: businessTimeZone,
    });
    return dateFormatter.format(start) + ", " + startTime + " – " + dateFormatter.format(end) + ", " + endTime;
  }

  if (startDate < weekStart) return "Continues into this week · " + endTime;
  return startTime + " – " + endTime;
}

function typeLabel(item: CalendarItem) {
  if (item.item_type === "appointment") return "Appointment";
  if (item.item_type === "training") return "Training";
  if (item.item_type === "event") return "Event booking";
  return "Blocked time";
}

export function OwnerWeeklyCalendar() {
  const [session, setSession] = useState<Session | null>(null);
  const [items, setItems] = useState<CalendarItem[]>([]);
  const [weekStart, setWeekStart] = useState(currentWeekStart);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const initialWeekRef = useRef(weekStart);

  const refresh = useCallback(async (active: Session, week: string) => {
    await assertOwner(active);
    const result = await requestCalendarWeek(active, week);
    setItems(result.items);
    setError("");
    return result.session;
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
        setLoading(true);
        try {
          const refreshed = await refresh(saved, initialWeekRef.current);
          if (active) setSession(refreshed);
        } catch (cause) {
          saveSession(null);
          if (active) {
            setItems([]);
            setError(cause instanceof Error ? cause.message : "Studio access could not be verified.");
          }
        } finally {
          if (active) setLoading(false);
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
        void refresh(session, weekStart).then(setSession).catch(cause => {
          setError(cause instanceof Error ? cause.message : "Could not refresh the studio calendar.");
        });
      }
    };
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleFocus);
    return () => {
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleFocus);
    };
  }, [session, weekStart, refresh]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (!configured) throw new Error("Studio access is not configured. Contact the site administrator.");
      const result = await authRequest("token?grant_type=password", { email: email.trim(), password });
      if (!result.access_token || !result.refresh_token) throw new Error("Sign-in did not return a valid session.");
      const next = {
        ...result,
        expires_at: Math.floor(Date.now() / 1000) + Number(result.expires_in || 3600),
      } as Session;
      await assertOwner(next);
      const refreshed = await refresh(next, weekStart);
      saveSession(refreshed);
      setSession(refreshed);
      setPassword("");
    } catch (cause) {
      saveSession(null);
      setSession(null);
      setItems([]);
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function changeWeek(nextWeek: string) {
    setWeekStart(nextWeek);
    setItems([]);
    setError("");
    if (!session) return;
    setLoading(true);
    try {
      const refreshed = await refresh(session, nextWeek);
      setSession(refreshed);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load this week.");
    } finally {
      setLoading(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      if (session) {
        await fetch(supabaseUrl + "/auth/v1/logout", {
          method: "POST",
          headers: { apikey: anonKey, Authorization: "Bearer " + session.access_token },
        });
      }
    } finally {
      saveSession(null);
      setSession(null);
      setItems([]);
      setBusy(false);
    }
  }

  const days = weekDays(weekStart);
  const groupedItems = new Map<string, CalendarItem[]>();
  const weekStartInstant = new Date(weekStart + "T00:00:00+02:00");
  for (const item of items) {
    const start = new Date(item.starts_at);
    const visibleStart = start < weekStartInstant ? weekStartInstant : start;
    const day = dateKeyInStudio(visibleStart);
    groupedItems.set(day, [...(groupedItems.get(day) ?? []), item]);
  }

  if (!ready) {
    return <div className="studio-calendar-status" role="status">Checking studio access…</div>;
  }

  if (!configured) {
    return (
      <div className="account-panel studio-calendar-access">
        <h2>Owner access is not configured</h2>
        <p className="account-muted">The required public Supabase connection values are not available in this website build. No calendar data has been requested.</p>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="account-panel studio-calendar-access">
        <p className="eyebrow">Owner access</p>
        <h2>Sign in to view the studio calendar</h2>
        <p className="account-muted">The weekly calendar is restricted to the studio owner.</p>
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
    <div className="studio-calendar">
      <div className="studio-calendar-toolbar">
        <div>
          <p className="studio-calendar-owner">{session.user?.email || "Studio owner"}</p>
          <p className="studio-calendar-range">{formatWeekRange(weekStart)}</p>
        </div>
        <div className="studio-calendar-actions">
          <button className="outline-button" type="button" onClick={() => void changeWeek(shiftWeek(weekStart, -1))} disabled={loading}>Previous week</button>
          <button className="outline-button" type="button" onClick={() => void changeWeek(currentWeekStart())} disabled={loading || weekStart === currentWeekStart()}>Today</button>
          <button className="outline-button" type="button" onClick={() => void changeWeek(shiftWeek(weekStart, 1))} disabled={loading}>Next week</button>
          <button className="outline-button" type="button" onClick={signOut} disabled={busy}>Sign out</button>
        </div>
      </div>

      {error && <p className="account-error" role="alert">{error}</p>}
      <p className="studio-calendar-note">
        This calendar shows confirmed appointments, confirmed training and event reservations, and active studio blocks. A blank period is not confirmation that a customer appointment is available.
      </p>
      <p className="studio-calendar-count">
        {loading ? "Loading calendar…" : items.length + " schedule entr" + (items.length === 1 ? "y" : "ies")}
      </p>

      <div className="studio-calendar-days" aria-live="polite">
        {days.map(day => {
          const dayItems = groupedItems.get(day) ?? [];
          return (
            <section className="studio-calendar-day" key={day}>
              <h2>{formatDayHeading(day)}</h2>
              {dayItems.length === 0 ? (
                <p className="studio-calendar-empty-day">No bookings or blocks recorded.</p>
              ) : (
                <ul className="studio-calendar-list">
                  {dayItems.map(item => (
                    <li className="studio-calendar-item" data-kind={item.item_type}
                      key={item.item_type + "-" + item.calendar_item_id + "-" + item.starts_at}>
                      <div className="studio-calendar-item-time">
                        <strong>{formatTimeRange(item, weekStart)}</strong>
                        <span>{typeLabel(item)}</span>
                      </div>
                      <div className="studio-calendar-item-details">
                        <h3>{item.title}</h3>
                        {item.detail && <p>{item.detail}</p>}
                        {item.calendar_allocation_status === "missing" && (
                          <p className="studio-calendar-warning" role="status">
                            Active calendar reservation is missing. Reconcile this confirmed appointment before relying on its displayed time.
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
      <div className="studio-calendar-footer">
        <Link className="studio-calendar-footer-link" href="/studio/appointments">Review appointment requests</Link>
        <Link className="studio-calendar-footer-link" href="/studio/schedule">Open upcoming appointments</Link>
      </div>
    </div>
  );
}
