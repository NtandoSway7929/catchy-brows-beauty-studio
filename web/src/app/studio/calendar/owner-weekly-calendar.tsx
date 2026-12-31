"use client";

import { clearOwnerSession } from "@/lib/browser-session";
import { brokerFetch, getBrokerSession, getOwnerMfaStatus, signInWithBroker, signOutWithBroker, type CbbsSession } from "@/lib/cbbs-api";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";

type Session = CbbsSession;

type CalendarItem = {
  calendar_item_id: string;
  item_type: "appointment" | "training" | "event" | "blocked";
  starts_at: string;
  ends_at: string | null;
  title: string;
  detail: string | null;
  calendar_allocation_status: "reserved" | "missing" | "not_applicable";
};


type CalendarBlock = {
  block_id: string;
  title: string;
  reason: string | null;
  starts_at: string;
  ends_at: string;
  is_active: boolean;
};

const configured = true;
const businessTimeZone = "Africa/Johannesburg";




async function currentSession(): Promise<Session | null> {
  try { return await getBrokerSession(); } catch { return null; }
}

async function assertOwner(_session: Session) {
  const status = await getOwnerMfaStatus();
  if (!status.is_owner || !status.access_granted || status.current_aal !== "aal2") {
    throw new Error("This account does not currently have verified studio owner access.");
  }
}


async function callOwnerRpc<T>(_session: Session, rpcName: string, body: Record<string, unknown>) {
  const response = await brokerFetch("/api/owner/rpc/" + rpcName, {
    method: "POST",
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error("The studio operation could not be completed.");
  return { session: _session, data: data as T };
}

async function requestCalendarBlocks(session: Session, offset: number) {
  const from = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const to = new Date(Date.now() + 180 * 86_400_000).toISOString();
  return callOwnerRpc<CalendarBlock[]>(session, "cbbs_owner_list_calendar_blocks", {
    p_from: from,
    p_to: to,
    p_limit: 50,
    p_offset: offset,
  });
}

function studioDateTimeInput(value: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: businessTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day") + "T" + part("hour") + ":" + part("minute");
}

function studioDateTimeToIso(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    throw new Error("Enter a valid start and end date and time.");
  }
  const wallClock = new Date(value + ":00.000Z");
  if (!Number.isFinite(wallClock.getTime())) throw new Error("Enter a valid start and end date and time.");
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: businessTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(wallClock);
  const part = (type: string) => Number(parts.find(item => item.type === type)?.value ?? "0");
  const zonedAsUtc = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );
  const offset = zonedAsUtc - wallClock.getTime();
  return new Date(wallClock.getTime() - offset).toISOString();
}

function defaultBlockDateTimes() {
  const tomorrow = new Date(Date.now() + 86_400_000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: businessTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(tomorrow);
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  const date = part("year") + "-" + part("month") + "-" + part("day");
  return { startsAt: date + "T09:00", endsAt: date + "T10:00" };
}

function formatBlockDateTime(value: string) {
  return new Intl.DateTimeFormat("en-ZA", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: businessTimeZone,
  }).format(new Date(value));
}

async function requestCalendarWeek(session: Session, weekStart: string) {
  const result = await callOwnerRpc<CalendarItem[]>(session, "cbbs_owner_week_calendar", {
    p_week_start: weekStart,
  });
  return {
    session: result.session,
    items: Array.isArray(result.data) ? result.data : [],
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
  const [blocks, setBlocks] = useState<CalendarBlock[]>([]);
  const [blockHasMore, setBlockHasMore] = useState(false);
  const [blockOffset, setBlockOffset] = useState(0);
  const [blockLoadingMore, setBlockLoadingMore] = useState(false);
  const [blockSaving, setBlockSaving] = useState(false);
  const [blockWorkingId, setBlockWorkingId] = useState<string | null>(null);
  const [blockFormOpen, setBlockFormOpen] = useState(false);
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [blockTitle, setBlockTitle] = useState("");
  const [blockReason, setBlockReason] = useState("");
  const [blockStart, setBlockStart] = useState(() => defaultBlockDateTimes().startsAt);
  const [blockEnd, setBlockEnd] = useState(() => defaultBlockDateTimes().endsAt);
  const [blockError, setBlockError] = useState("");
  const [blockStatus, setBlockStatus] = useState("");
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
    const blockResult = await requestCalendarBlocks(result.session, 0);
    setItems(result.items);
    setBlocks(Array.isArray(blockResult.data) ? blockResult.data : []);
    setBlockOffset(Array.isArray(blockResult.data) ? blockResult.data.length : 0);
    setBlockHasMore(Array.isArray(blockResult.data) && blockResult.data.length === 50);
    setError("");
    return blockResult.session;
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
          clearOwnerSession();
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
      const next = await signInWithBroker(email.trim(), password);
      await assertOwner(next);
      const refreshed = await refresh(next, weekStart);
      clearOwnerSession();
      setSession(refreshed);
      setPassword("");
    } catch (cause) {
      clearOwnerSession();
      setSession(null);
      setItems([]);
      setBlocks([]);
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

  function openNewBlockForm() {
    const defaults = defaultBlockDateTimes();
    setEditingBlockId(null);
    setBlockTitle("");
    setBlockReason("");
    setBlockStart(defaults.startsAt);
    setBlockEnd(defaults.endsAt);
    setBlockError("");
    setBlockStatus("");
    setBlockFormOpen(true);
  }

  function openEditBlockForm(block: CalendarBlock) {
    setEditingBlockId(block.block_id);
    setBlockTitle(block.title);
    setBlockReason(block.reason ?? "");
    setBlockStart(studioDateTimeInput(block.starts_at));
    setBlockEnd(studioDateTimeInput(block.ends_at));
    setBlockError("");
    setBlockStatus("");
    setBlockFormOpen(true);
  }

  function closeBlockForm() {
    setBlockFormOpen(false);
    setEditingBlockId(null);
    setBlockError("");
  }

  async function saveCalendarBlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || blockSaving) return;
    setBlockSaving(true);
    setBlockError("");
    setBlockStatus("");
    try {
      const startsAt = studioDateTimeToIso(blockStart);
      const endsAt = studioDateTimeToIso(blockEnd);
      if (new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
        throw new Error("The end time must be later than the start time.");
      }
      if (!blockTitle.trim() || blockTitle.trim().length > 160) {
        throw new Error("Enter a title of up to 160 characters.");
      }
      if (blockReason.length > 2000) throw new Error("The internal reason must be 2,000 characters or fewer.");

      const isEditing = Boolean(editingBlockId);
      const result = isEditing
        ? await callOwnerRpc<string>(session, "cbbs_owner_update_calendar_block", {
            p_block_id: editingBlockId,
            p_title: blockTitle.trim(),
            p_reason: blockReason.trim() || null,
            p_starts_at: startsAt,
            p_ends_at: endsAt,
            p_is_active: blocks.find(block => block.block_id === editingBlockId)?.is_active ?? true,
          })
        : await callOwnerRpc<string>(session, "cbbs_owner_create_calendar_block", {
            p_title: blockTitle.trim(),
            p_reason: blockReason.trim() || null,
            p_starts_at: startsAt,
            p_ends_at: endsAt,
          });

      clearOwnerSession();
      const refreshed = await refresh(result.session, weekStart);
      clearOwnerSession();
      setSession(refreshed);
      setBlockFormOpen(false);
      setEditingBlockId(null);
      setBlockStatus(isEditing ? "Calendar block updated." : "Calendar block created.");
    } catch (cause) {
      setBlockError(cause instanceof Error ? cause.message : "The calendar block could not be saved.");
    } finally {
      setBlockSaving(false);
    }
  }

  async function toggleCalendarBlock(block: CalendarBlock) {
    if (!session || blockWorkingId) return;
    setBlockWorkingId(block.block_id);
    setBlockError("");
    setBlockStatus("");
    try {
      const result = await callOwnerRpc<string>(session, "cbbs_owner_update_calendar_block", {
        p_block_id: block.block_id,
        p_title: block.title,
        p_reason: block.reason,
        p_starts_at: block.starts_at,
        p_ends_at: block.ends_at,
        p_is_active: !block.is_active,
      });
      clearOwnerSession();
      const refreshed = await refresh(result.session, weekStart);
      clearOwnerSession();
      setSession(refreshed);
      setBlockStatus(block.is_active ? "Calendar block deactivated." : "Calendar block reactivated.");
    } catch (cause) {
      setBlockError(cause instanceof Error ? cause.message : "The calendar block could not be updated.");
    } finally {
      setBlockWorkingId(null);
    }
  }

  async function loadMoreCalendarBlocks() {
    if (!session || blockLoadingMore || !blockHasMore) return;
    setBlockLoadingMore(true);
    setBlockError("");
    try {
      const result = await requestCalendarBlocks(session, blockOffset);
      clearOwnerSession();
      setSession(result.session);
      const rows = Array.isArray(result.data) ? result.data : [];
      setBlocks(current => [...current, ...rows]);
      setBlockOffset(current => current + rows.length);
      setBlockHasMore(rows.length === 50);
    } catch (cause) {
      setBlockError(cause instanceof Error ? cause.message : "Could not load more calendar blocks.");
    } finally {
      setBlockLoadingMore(false);
    }
  }


  async function signOut() {
  setBusy(true);
  try { await signOutWithBroker(); }
  finally {
    clearOwnerSession();
    setSession(null);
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
      <section className="studio-block-manager" aria-labelledby="studio-block-manager-heading">
        <div className="studio-block-manager-heading">
          <div>
            <h2 id="studio-block-manager-heading">Manage calendar blocks</h2>
            <p>Record periods when the studio is unavailable. Deactivate a block to preserve its history without using it to prevent bookings.</p>
          </div>
          <button className="button" type="button" onClick={openNewBlockForm} disabled={blockSaving || Boolean(blockWorkingId)}>
            Add blocked time
          </button>
        </div>

        {blockError && <p className="account-error" role="alert">{blockError}</p>}
        {blockStatus && <p className="studio-block-status" role="status">{blockStatus}</p>}

        {blockFormOpen && (
          <form className="studio-block-form" onSubmit={saveCalendarBlock}>
            <h3>{editingBlockId ? "Edit calendar block" : "Create calendar block"}</h3>
            <label className="field-label">Title
              <input value={blockTitle} onChange={event => setBlockTitle(event.target.value)} maxLength={160} required />
            </label>
            <label className="field-label">Internal reason (optional)
              <textarea value={blockReason} onChange={event => setBlockReason(event.target.value)} maxLength={2000} rows={3} />
            </label>
            <div className="studio-block-time-fields">
              <label className="field-label">Starts
                <input type="datetime-local" value={blockStart} onChange={event => setBlockStart(event.target.value)} required />
              </label>
              <label className="field-label">Ends
                <input type="datetime-local" value={blockEnd} onChange={event => setBlockEnd(event.target.value)} required />
              </label>
            </div>
            <p className="studio-block-time-note">Times are interpreted in the studio’s Africa/Johannesburg timezone.</p>
            <div className="studio-block-form-actions">
              <button className="button" type="submit" disabled={blockSaving}>
                {blockSaving ? "Saving…" : editingBlockId ? "Save changes" : "Create block"}
              </button>
              <button className="outline-button" type="button" onClick={closeBlockForm} disabled={blockSaving}>Cancel</button>
            </div>
          </form>
        )}

        {blocks.length === 0 ? (
          <p className="studio-block-empty">No blocks are recorded in the current management window.</p>
        ) : (
          <ul className="studio-block-list">
            {blocks.map(block => (
              <li className="studio-block-row" data-active={block.is_active ? "true" : "false"} key={block.block_id}>
                <div className="studio-block-details">
                  <div className="studio-block-title-row">
                    <h3>{block.title}</h3>
                    <span>{block.is_active ? "Active" : "Inactive"}</span>
                  </div>
                  <p>{formatBlockDateTime(block.starts_at)} – {formatBlockDateTime(block.ends_at)}</p>
                  {block.reason && <p className="studio-block-reason">{block.reason}</p>}
                </div>
                <div className="studio-block-row-actions">
                  <button className="outline-button" type="button" onClick={() => openEditBlockForm(block)} disabled={blockSaving || Boolean(blockWorkingId)}>
                    Edit
                  </button>
                  <button className="outline-button" type="button" onClick={() => void toggleCalendarBlock(block)} disabled={blockSaving || blockWorkingId === block.block_id}>
                    {blockWorkingId === block.block_id ? "Updating…" : block.is_active ? "Deactivate" : "Reactivate"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {blockHasMore && (
          <button className="outline-button studio-block-more" type="button" onClick={loadMoreCalendarBlocks} disabled={blockLoadingMore}>
            {blockLoadingMore ? "Loading…" : "Load more blocks"}
          </button>
        )}
        <p className="studio-block-footnote">The list covers the previous 30 days and the next 180 days. Changes are audited. Active blocks cannot overlap existing confirmed reservations.</p>
      </section>

      <div className="studio-calendar-footer">
        <Link className="studio-calendar-footer-link" href="/studio/appointments">Review appointment requests</Link>
        <Link className="studio-calendar-footer-link" href="/studio/schedule">Open upcoming appointments</Link>
      </div>
    </div>
  );
}
