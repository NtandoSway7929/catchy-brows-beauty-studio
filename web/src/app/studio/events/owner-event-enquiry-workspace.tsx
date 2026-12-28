"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type Session = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user?: { id: string; email?: string };
};

type EventEnquiry = {
  enquiry_id: string;
  customer_name: string;
  customer_email: string | null;
  customer_phone: string | null;
  event_type: string;
  event_date: string;
  venue_name: string | null;
  venue_address: string | null;
  group_size: number;
  preferred_completion_time: string | null;
  requested_services: string[];
  customer_message: string | null;
  status: "submitted" | "under_review" | "quoted" | "accepted" | "declined" | "withdrawn";
  owner_response: string | null;
  reviewed_at: string | null;
  declined_at: string | null;
  created_at: string;
  updated_at: string;
};

type Workspace = { enquiries: EventEnquiry[] };
type Filter = "all" | "submitted" | "under_review" | "declined" | "quoted" | "accepted" | "withdrawn";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const storageKey = "cbbs.owner.session.v1";
const configured = Boolean(supabaseUrl && anonKey);
const timeZone = "Africa/Johannesburg";

function saveSession(session: Session | null) {
  if (session) localStorage.setItem(storageKey, JSON.stringify(session));
  else localStorage.removeItem(storageKey);
}

function readSession(): Session | null {
  try {
    const value = localStorage.getItem(storageKey);
    return value ? JSON.parse(value) as Session : null;
  } catch {
    return null;
  }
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
    user_id: "eq." + (session.user?.id || ""),
    role: "eq.owner",
  });
  const response = await fetch(supabaseUrl + "/rest/v1/user_roles?" + query, {
    headers: { apikey: anonKey, Authorization: "Bearer " + session.access_token },
  });
  if (!response.ok) throw new Error("Could not verify studio access. Please sign in again.");
  const roles = await response.json().catch(() => []);
  if (!Array.isArray(roles) || roles.length !== 1) {
    throw new Error("This account does not have studio owner access.");
  }
}

async function rpc<T>(session: Session, name: string, args: Record<string, unknown>) {
  let active = session;
  const request = (value: Session) => fetch(supabaseUrl + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: "Bearer " + value.access_token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  let response = await request(active);
  if (response.status === 401 && active.refresh_token) {
    const refreshed = await authRequest("token?grant_type=refresh_token", {
      refresh_token: active.refresh_token,
    });
    if (!refreshed.access_token || !refreshed.refresh_token) {
      throw new Error("Your studio session expired. Sign in again.");
    }
    active = {
      ...refreshed,
      expires_at: Math.floor(Date.now() / 1000) + Number(refreshed.expires_in || 3600),
    } as Session;
    saveSession(active);
    response = await request(active);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.details || data.hint || "The studio operation could not be completed.");
  }
  return { session: active, data: data as T };
}

function displayDate(value: string) {
  return new Intl.DateTimeFormat("en-ZA", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  }).format(new Date(value + "T12:00:00+02:00"));
}

function displayDateTime(value: string) {
  return new Intl.DateTimeFormat("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(value));
}

function statusLabel(value: EventEnquiry["status"]) {
  return value.replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase());
}

export function OwnerEventEnquiryWorkspace() {
  const [session, setSession] = useState<Session | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>({ enquiries: [] });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [decliningId, setDecliningId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (active: Session) => {
    const response = await rpc<Workspace>(active, "cbbs_owner_event_enquiry_workspace", {
      p_limit: 100,
    });
    const enquiries = Array.isArray(response.data?.enquiries) ? response.data.enquiries : [];
    setWorkspace({ enquiries });
    setError("");
    return response.session;
  }, []);

  const refresh = useCallback(async (active: Session) => {
    await assertOwner(active);
    return load(active);
  }, [load]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!configured) {
        if (mounted) setReady(true);
        return;
      }
      const saved = await currentSession();
      if (!mounted) return;
      if (saved) {
        setLoading(true);
        try {
          const next = await refresh(saved);
          if (mounted) setSession(next);
        } catch (cause) {
          saveSession(null);
          if (mounted) {
            setWorkspace({ enquiries: [] });
            setError(cause instanceof Error ? cause.message : "Studio access could not be verified.");
          }
        } finally {
          if (mounted) setLoading(false);
        }
      }
      if (mounted) setReady(true);
    })();
    return () => { mounted = false; };
  }, [refresh]);

  useEffect(() => {
    if (!session) return;
    const refreshOnFocus = () => {
      if (document.visibilityState === "visible") {
        void refresh(session).then(setSession).catch(cause => {
          setError(cause instanceof Error ? cause.message : "Could not refresh event enquiries.");
        });
      }
    };
    window.addEventListener("focus", refreshOnFocus);
    document.addEventListener("visibilitychange", refreshOnFocus);
    return () => {
      window.removeEventListener("focus", refreshOnFocus);
      document.removeEventListener("visibilitychange", refreshOnFocus);
    };
  }, [session, refresh]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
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
      const refreshed = await refresh(next);
      saveSession(refreshed);
      setSession(refreshed);
      setPassword("");
    } catch (cause) {
      saveSession(null);
      setSession(null);
      setWorkspace({ enquiries: [] });
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
    } finally {
      setBusy(false);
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
      setWorkspace({ enquiries: [] });
      setBusy(false);
    }
  }

  async function refreshNow() {
    if (!session || busy || loading) return;
    setLoading(true);
    setError("");
    try {
      const next = await refresh(session);
      setSession(next);
      setNotice("Event enquiries refreshed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not refresh event enquiries.");
    } finally {
      setLoading(false);
    }
  }

  async function updateStatus(item: EventEnquiry, status: "under_review" | "declined") {
    if (!session || savingId) return;
    const responseText = (notes[item.enquiry_id] ?? "").trim();
    if (status === "declined" && responseText.length < 3) {
      setError("Enter a reason before declining this event enquiry.");
      return;
    }
    setSavingId(item.enquiry_id);
    setError("");
    setNotice("");
    try {
      const result = await rpc(session, "cbbs_owner_set_event_enquiry_status", {
        p_enquiry_id: item.enquiry_id,
        p_status: status,
        p_owner_response: responseText || null,
      });
      setSession(result.session);
      const next = await refresh(result.session);
      setSession(next);
      setDecliningId(null);
      setNotice(status === "declined"
        ? "Event enquiry declined. The reason is recorded internally and has not been sent to the customer."
        : "Event enquiry moved to under review. No customer message was sent.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the event enquiry.");
    } finally {
      setSavingId(null);
    }
  }

  const filtered = useMemo(
    () => workspace.enquiries.filter(item => filter === "all" || item.status === filter),
    [workspace.enquiries, filter],
  );
  const openCount = workspace.enquiries.filter(item =>
    item.status === "submitted" || item.status === "under_review"
  ).length;

  if (!ready) {
    return <div className="account-panel" role="status">Checking studio access…</div>;
  }

  if (!configured) {
    return (
      <div className="account-notice" role="status">
        <strong>Studio access is not configured.</strong>
        <p>The GitHub Pages build needs the Supabase project URL and public anon key. Never add a service-role key to this website.</p>
      </div>
    );
  }

  if (!session) {
    return (
      <section className="account-panel">
        <p className="eyebrow">Restricted studio access</p>
        <h2>Owner sign in</h2>
        <p className="account-muted">Only an account assigned the studio owner role can review event enquiries and customer contact details.</p>
        {error && <p className="account-error" role="alert">{error}</p>}
        <form className="account-form" onSubmit={signIn}>
          <label className="field-label">Owner email
            <input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} />
          </label>
          <label className="field-label">Password
            <input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />
          </label>
          <button className="button" type="submit" disabled={busy}>{busy ? "Verifying…" : "Sign in"}</button>
        </form>
      </section>
    );
  }

  return (
    <div className="account-shell owner-event-enquiry-shell">
      <section className="account-panel">
        <div className="account-panel-heading">
          <div>
            <p className="eyebrow">Owner workspace</p>
            <h2>Event enquiries</h2>
            <p>{openCount} awaiting review · Showing the latest {workspace.enquiries.length} enquiries</p>
          </div>
          <div className="inline-links">
            <button className="outline-button" type="button" onClick={refreshNow} disabled={busy || loading}>
              {loading ? "Refreshing…" : "Refresh"}
            </button>
            <button className="outline-button" type="button" onClick={signOut} disabled={busy}>Sign out</button>
          </div>
        </div>

        <div className="inline-links" aria-label="Filter event enquiries">
          {(["all", "submitted", "under_review", "declined", "quoted", "accepted", "withdrawn"] as Filter[]).map(value => (
            <button
              className="filter-chip"
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {value === "all" ? "All" : statusLabel(value)}
            </button>
          ))}
        </div>

        <p className="account-footnote">
          Submitting an enquiry does not reserve the date or confirm services. This workspace only supports owner review and decline. Quote creation, customer quote acceptance and event booking remain separate release work. Internal notes and decline reasons are not sent to customers.
        </p>

        {notice && <p className="account-message" role="status">{notice}</p>}
        {error && <p className="account-error" role="alert">{error}</p>}

        {filtered.length ? (
          <div className="account-appointments">
            {filtered.map(item => (
              <article className="account-appointment owner-event-enquiry" key={item.enquiry_id}>
                <div>
                  <span className="account-status">{statusLabel(item.status)} · Submitted {displayDateTime(item.created_at)}</span>
                  <h3>{item.event_type} · {displayDate(item.event_date)}</h3>
                  <p><strong>{item.customer_name}</strong> · Group of {item.group_size}</p>
                  {(item.customer_email || item.customer_phone) && (
                    <p>
                      {item.customer_email && <a href={"mailto:" + item.customer_email}>{item.customer_email}</a>}
                      {item.customer_email && item.customer_phone ? " · " : ""}
                      {item.customer_phone && <a href={"tel:" + item.customer_phone}>{item.customer_phone}</a>}
                    </p>
                  )}
                  {(item.venue_name || item.venue_address) && (
                    <p>{[item.venue_name, item.venue_address].filter(Boolean).join(" · ")}</p>
                  )}
                  {item.preferred_completion_time && <p>Preferred completion: {item.preferred_completion_time.slice(0, 5)} SAST</p>}
                  <p><strong>Requested services:</strong> {item.requested_services.join(", ")}</p>
                  {item.customer_message && <p><strong>Customer details:</strong> {item.customer_message}</p>}
                  {item.owner_response && <p><strong>Internal owner note:</strong> {item.owner_response}</p>}
                  {item.reviewed_at && <p>Last reviewed: {displayDateTime(item.reviewed_at)}</p>}
                </div>

                {(item.status === "submitted" || item.status === "under_review") && (
                  <div className="owner-event-enquiry-actions">
                    <label className="field-label">Internal note
                      <textarea
                        rows={2}
                        maxLength={2000}
                        value={notes[item.enquiry_id] ?? item.owner_response ?? ""}
                        onChange={event => setNotes(current => ({ ...current, [item.enquiry_id]: event.target.value }))}
                        placeholder="Private note for the studio team"
                      />
                    </label>
                    <div className="inline-links">
                      <button
                        className="outline-button"
                        type="button"
                        disabled={savingId === item.enquiry_id || Boolean(savingId)}
                        onClick={() => updateStatus(item, "under_review")}
                      >
                        {savingId === item.enquiry_id ? "Saving…" : item.status === "under_review" ? "Save review note" : "Mark under review"}
                      </button>
                      <button
                        className="outline-button"
                        type="button"
                        disabled={savingId === item.enquiry_id || Boolean(savingId)}
                        onClick={() => { setDecliningId(decliningId === item.enquiry_id ? null : item.enquiry_id); setError(""); }}
                      >
                        Decline
                      </button>
                    </div>
                    {decliningId === item.enquiry_id && (
                      <div className="account-notice">
                        <p><strong>Confirm decline</strong></p>
                        <p>This reason is stored in the owner workspace only. It will not be sent to the customer.</p>
                        <label className="field-label">Reason
                          <textarea
                            rows={3}
                            maxLength={2000}
                            value={notes[item.enquiry_id] ?? item.owner_response ?? ""}
                            onChange={event => setNotes(current => ({ ...current, [item.enquiry_id]: event.target.value }))}
                            placeholder="Why can the studio not support this event enquiry?"
                            required
                          />
                        </label>
                        <button
                          className="button"
                          type="button"
                          disabled={savingId === item.enquiry_id || Boolean(savingId)}
                          onClick={() => updateStatus(item, "declined")}
                        >
                          {savingId === item.enquiry_id ? "Saving…" : "Confirm decline"}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <h2>No {filter === "all" ? "" : statusLabel(filter).toLowerCase() + " "}event enquiries</h2>
            <p>{filter === "all" ? "New online event enquiries will appear here after they pass the website security checks." : "There are no event enquiries in this status among the latest records."}</p>
          </div>
        )}
      </section>
    </div>
  );
}
