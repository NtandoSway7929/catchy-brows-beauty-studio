"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

type Session = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user?: { id: string; email?: string };
};
type RescheduleRequest = {
  request_id: string;
  appointment_id: string;
  customer_name: string;
  customer_email: string | null;
  customer_phone: string | null;
  appointment_status: string;
  current_start_at: string;
  current_end_at: string | null;
  proposed_start_at: string;
  proposed_end_at: string;
  location_type: string;
  customer_message: string | null;
  request_created_at: string;
};

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const storageKey = "cbbs.owner.session.v1";
const configured = Boolean(supabaseUrl && anonKey);

function readSession(): Session | null {
  try {
    const value = localStorage.getItem(storageKey);
    return value ? JSON.parse(value) as Session : null;
  } catch { return null; }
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
  if (!response.ok) throw new Error(data.msg || data.message || data.error_description || data.error || "Authentication request failed.");
  return data;
}
async function getCurrentSession(): Promise<Session | null> {
  const saved = readSession();
  if (!saved) return null;
  if (saved.expires_at && saved.expires_at * 1000 > Date.now() + 60_000) return saved;
  if (!saved.refresh_token) { saveSession(null); return null; }
  try {
    const refreshed = await authRequest("token?grant_type=refresh_token", { refresh_token: saved.refresh_token });
    const next = { ...refreshed, expires_at: Math.floor(Date.now() / 1000) + Number(refreshed.expires_in || 3600) } as Session;
    saveSession(next);
    return next;
  } catch { saveSession(null); return null; }
}
async function assertOwner(session: Session) {
  const response = await fetch(`${supabaseUrl}/rest/v1/user_roles?select=user_id&user_id=eq.${encodeURIComponent(session.user?.id || "")}&role=eq.owner`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}` },
  });
  if (!response.ok) throw new Error("Could not verify studio access. Please sign in again.");
  const roles = await response.json().catch(() => []);
  if (!Array.isArray(roles) || roles.length !== 1) throw new Error("This account does not have studio owner access.");
}
async function loadQueue(session: Session): Promise<RescheduleRequest[]> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_list_appointment_reschedule_requests`, {
    method: "POST",
    headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: "{}",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.details || "Could not load reschedule requests.");
  return Array.isArray(data) ? data as RescheduleRequest[] : [];
}
function formatDate(value: string | null) {
  if (!value) return "Not specified";
  return new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Johannesburg" }).format(new Date(value));
}

export function OwnerRescheduleQueue() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [requests, setRequests] = useState<RescheduleRequest[]>([]);
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refresh = useCallback(async (active: Session) => {
    await assertOwner(active);
    const rows = await loadQueue(active);
    setRequests(rows);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!configured) { setReady(true); return; }
      const saved = await getCurrentSession();
      if (!active) return;
      if (saved) {
        try {
          await refresh(saved);
          if (active) setSession(saved);
        } catch (e) {
          saveSession(null);
          if (active) setError(e instanceof Error ? e.message : "Studio access could not be verified.");
        }
      }
      if (active) setReady(true);
    })();
    return () => { active = false; };
  }, [refresh]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setMessage("");
    try {
      if (!configured) throw new Error("Studio access is not configured. Contact the site administrator.");
      const result = await authRequest("token?grant_type=password", { email: email.trim(), password });
      if (!result.access_token || !result.refresh_token) throw new Error("Sign-in did not return a valid session.");
      const next = { ...result, expires_at: Math.floor(Date.now() / 1000) + Number(result.expires_in || 3600) } as Session;
      await assertOwner(next);
      saveSession(next); setSession(next); setPassword("");
      await refresh(next);
      setMessage("Studio access verified.");
    } catch (e) {
      saveSession(null); setSession(null);
      setError(e instanceof Error ? e.message : "Could not sign in.");
    } finally { setBusy(false); }
  }

  async function review(item: RescheduleRequest, decision: "approved" | "declined") {
    if (!session) return;
    setReviewing(item.request_id); setError(""); setMessage("");
    try {
      const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_review_appointment_reschedule`, {
        method: "POST",
        headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          p_request_id: item.request_id,
          p_decision: decision,
          p_owner_response: responses[item.request_id]?.trim() || null,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.details || "The request could not be reviewed.");
      await refresh(session);
      setMessage(decision === "approved"
        ? "Reschedule approved. The appointment and calendar reservation have been moved together."
        : "Reschedule declined. The original confirmed appointment remains unchanged.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not review this request."); }
    finally { setReviewing(null); }
  }

  async function signOut() {
    setBusy(true);
    try {
      if (session) await fetch(`${supabaseUrl}/auth/v1/logout`, {
        method: "POST",
        headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}` },
      });
    } finally {
      saveSession(null); setSession(null); setRequests([]); setBusy(false); setMessage("You have signed out.");
    }
  }

  if (!ready) return <div className="account-panel" aria-live="polite">Checking studio access…</div>;

  return <div className="account-shell">
    {!configured && <div className="account-notice" role="status"><strong>Studio access is not configured.</strong><p>The GitHub Pages build needs the Supabase project URL and public anon key. Never add a service-role key to this website.</p></div>}
    {session ? <section className="account-panel">
      <div className="account-panel-heading">
        <div><p className="eyebrow">Owner workspace</p><h2>Pending requests</h2><p>{session.user?.email}</p></div>
        <button className="outline-button" type="button" onClick={signOut} disabled={busy}>Sign out</button>
      </div>
      {requests.length ? <div className="account-appointments">{requests.map(item => <article className="account-appointment" key={item.request_id}>
        <div><span className="account-status">Awaiting studio review</span><h3>{item.customer_name}</h3>
          <p>{item.customer_email || "No email recorded"}{item.customer_phone ? ` · ${item.customer_phone}` : ""}</p>
          <p>Received {formatDate(item.request_created_at)}</p>
        </div>
        <div className="account-reschedule">
          <strong>Current confirmed time</strong><p>{formatDate(item.current_start_at)} – {formatDate(item.current_end_at)}</p>
          <strong>Customer’s proposed time</strong><p>{formatDate(item.proposed_start_at)} – {formatDate(item.proposed_end_at)}</p>
          <p>Location: {item.location_type.replaceAll("_", " ")}</p>
          {item.customer_message && <p>Customer message: {item.customer_message}</p>}
        </div>
        <div className="account-reschedule-form">
          <label className="field-label">Response to customer (optional)
            <textarea rows={2} maxLength={1000} value={responses[item.request_id] || ""} onChange={e => setResponses(old => ({ ...old, [item.request_id]: e.target.value }))} />
          </label>
          <div className="inline-links">
            <button className="button" type="button" disabled={reviewing === item.request_id} onClick={() => review(item, "approved")}>{reviewing === item.request_id ? "Saving…" : "Approve change"}</button>
            <button className="outline-button" type="button" disabled={reviewing === item.request_id} onClick={() => review(item, "declined")}>Decline request</button>
          </div>
          <p className="account-muted">Approval rechecks calendar availability and moves the confirmed appointment and its reservation atomically. Declining leaves the original booking unchanged.</p>
        </div>
      </article>)}</div> : <div className="empty-state"><h2>No pending requests</h2><p>New customer reschedule requests will appear here.</p></div>}
    </section> : <section className="account-panel">
      <p className="eyebrow">Restricted studio access</p><h2>Owner sign in</h2>
      <p className="account-muted">Only an account already assigned the studio owner role can access this workspace. Customer registration does not grant owner access.</p>
      <form className="account-form" onSubmit={signIn}>
        <label className="field-label">Owner email<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label className="field-label">Password<input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></label>
        <button className="button" type="submit" disabled={busy || !configured}>{busy ? "Verifying…" : "Sign in"}</button>
      </form>
    </section>}
    {message && <p className="account-message" role="status">{message}</p>}
    {error && <p className="account-error" role="alert">{error}</p>}
    <p className="account-footnote">All review actions are checked again by the database against the authenticated owner role. The browser cannot approve or decline a request by itself.</p>
  </div>;
}
