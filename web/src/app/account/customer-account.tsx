"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

type Session = { access_token: string; refresh_token: string; expires_at?: number; user?: { id: string; email?: string; email_confirmed_at?: string | null } };
type Appointment = {
  appointment_id: string;
  appointment_status: string;
  requested_start_at: string;
  requested_end_at: string;
  location_type: string;
  created_at: string;
  latest_reschedule_request_id: string | null;
  proposed_start_at: string | null;
  proposed_end_at: string | null;
  reschedule_status: string | null;
  owner_response: string | null;
  reviewed_at: string | null;
};

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const storageKey = "cbbs.customer.session.v1";

function configured() { return Boolean(supabaseUrl && anonKey); }
function readSession(): Session | null {
  try { const value = localStorage.getItem(storageKey); return value ? JSON.parse(value) as Session : null; }
  catch { return null; }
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
async function currentSession(): Promise<Session | null> {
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
async function loadAppointments(session: Session): Promise<Appointment[]> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_customer_list_appointments`, {
    method: "POST",
    headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: "{}",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.details || "Could not load your appointments.");
  return Array.isArray(data) ? data as Appointment[] : [];
}
function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Johannesburg" }).format(new Date(value));
}

export function CustomerAccount() {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [rescheduleStart, setRescheduleStart] = useState<Record<string, string>>({});
  const [rescheduleMessage, setRescheduleMessage] = useState<Record<string, string>>({});
  const [rescheduleBusy, setRescheduleBusy] = useState<string | null>(null);

  const refreshAppointments = useCallback(async (active: Session) => {
    const rows = await loadAppointments(active);
    setAppointments(rows);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!configured()) { setReady(true); return; }
      const saved = await currentSession();
      if (!active) return;
      setSession(saved);
      if (saved) {
        try { await refreshAppointments(saved); }
        catch (e) { if (active) setError(e instanceof Error ? e.message : "Could not load your account."); }
      }
      if (active) setReady(true);
    })();
    return () => { active = false; };
  }, [refreshAppointments]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      if (!configured()) throw new Error("Customer account access is not configured yet. Please contact the studio.");
      if (mode === "signup") {
        await authRequest("signup", { email: email.trim(), password, options: { emailRedirectTo: window.location.href } });
        setMessage("Registration received. Check your email and confirm your address before signing in. The studio must then link your verified account to your existing customer record.");
        setMode("signin"); setPassword("");
      } else {
        const result = await authRequest("token?grant_type=password", { email: email.trim(), password });
        if (!result.access_token || !result.refresh_token) throw new Error("Sign-in did not return a session. Confirm your email address and try again.");
        const next = { ...result, expires_at: Math.floor(Date.now() / 1000) + Number(result.expires_in || 3600) } as Session;
        saveSession(next); setSession(next); setPassword("");
        await refreshAppointments(next);
        setMessage("You are signed in.");
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong. Please try again."); }
    finally { setBusy(false); }
  }

  async function requestReschedule(item: Appointment) {
    if (!session) return;
    const startValue = rescheduleStart[item.appointment_id];
    if (!startValue) { setError("Choose a proposed date and time first."); return; }
    const proposedStart = new Date(startValue);
    const existingStart = new Date(item.requested_start_at);
    const existingEnd = new Date(item.requested_end_at);
    const duration = existingEnd.getTime() - existingStart.getTime();
    if (!Number.isFinite(proposedStart.getTime()) || duration <= 0) { setError("The proposed appointment time is invalid."); return; }
    const proposedEnd = new Date(proposedStart.getTime() + duration);
    setRescheduleBusy(item.appointment_id); setError(""); setMessage("");
    try {
      const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_customer_request_appointment_reschedule`, {
        method: "POST",
        headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          p_appointment_id: item.appointment_id,
          p_proposed_start_at: proposedStart.toISOString(),
          p_proposed_end_at: proposedEnd.toISOString(),
          p_customer_message: rescheduleMessage[item.appointment_id] || null,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.details || "The studio could not receive this reschedule request.");
      await refreshAppointments(session);
      setMessage("Your reschedule request has been sent. Your current appointment remains in place until the studio approves the change.");
      setRescheduleStart(old => ({ ...old, [item.appointment_id]: "" }));
      setRescheduleMessage(old => ({ ...old, [item.appointment_id]: "" }));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not submit the reschedule request."); }
    finally { setRescheduleBusy(null); }
  }

  async function signOut() {
    setBusy(true); setError(""); setMessage("");
    try {
      if (session) await fetch(`${supabaseUrl}/auth/v1/logout`, { method: "POST", headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}` } });
    } finally {
      saveSession(null); setSession(null); setAppointments([]); setBusy(false); setMessage("You have signed out.");
    }
  }

  if (!ready) return <div className="account-panel" aria-live="polite">Loading your account…</div>;

  return <div className="account-shell">
    {!configured() && <div className="account-notice" role="status"><strong>Account setup is not complete.</strong><p>The studio&apos;s Supabase project URL and public key must be added to the GitHub Pages build configuration before customers can register or sign in. No private database key belongs in this website.</p></div>}
    {session ? <section className="account-panel">
      <div className="account-panel-heading"><div><p className="eyebrow">Customer account</p><h2>Welcome back</h2><p>{session.user?.email || email}</p></div><button className="outline-button" onClick={signOut} disabled={busy}>Sign out</button></div>
      <h3>Your appointments</h3>
      {appointments.length ? <div className="account-appointments">{appointments.map(item => <article className="account-appointment" key={item.appointment_id}>
        <div><span className="account-status">{item.appointment_status.replaceAll("_", " ")}</span><h4>{formatDate(item.requested_start_at)}</h4><p>Ends {formatDate(item.requested_end_at)} · {item.location_type.replaceAll("_", " ")}</p></div>
        {item.reschedule_status && <div className="account-reschedule"><strong>Reschedule request: {item.reschedule_status}</strong>{item.proposed_start_at && <p>Requested time: {formatDate(item.proposed_start_at)}</p>}{item.owner_response && <p>Studio response: {item.owner_response}</p>}</div>}
        {item.appointment_status === "confirmed" && item.reschedule_status !== "pending" && <div className="account-reschedule-form">
          <strong>Request a different time</strong>
          <label className="field-label">Proposed new start<input type="datetime-local" value={rescheduleStart[item.appointment_id] || ""} onChange={e => setRescheduleStart(old => ({ ...old, [item.appointment_id]: e.target.value }))} /></label>
          <label className="field-label">Message to the studio (optional)<textarea rows={2} maxLength={1000} value={rescheduleMessage[item.appointment_id] || ""} onChange={e => setRescheduleMessage(old => ({ ...old, [item.appointment_id]: e.target.value }))} /></label>
          <button className="outline-button" type="button" disabled={rescheduleBusy === item.appointment_id || !rescheduleStart[item.appointment_id]} onClick={() => requestReschedule(item)}>{rescheduleBusy === item.appointment_id ? "Sending…" : "Send reschedule request"}</button>
          <p className="account-muted">Requests must be made at least 24 hours before the proposed time. The existing booking stays confirmed unless the studio approves your request. Appointment length is preserved.</p>
        </div>}
      </article>)}</div> : <p className="account-muted">No appointments are currently linked to this account. If you already have a studio booking, contact CBBS and ask the owner to link your verified account to your customer record.</p>}
      <p className="account-muted">Appointment changes are reviewed by the studio. Your original booking remains in place until the studio approves a reschedule.</p>
    </section> : <section className="account-panel">
      <p className="eyebrow">Customer access</p><h2>{mode === "signin" ? "Sign in to your account" : "Create your account"}</h2>
      <p className="account-muted">{mode === "signin" ? "View appointments associated with your verified customer account." : "Register with the same email address you have given the studio. Email confirmation is required."}</p>
      <form className="account-form" onSubmit={submit}>
        <label className="field-label">Email address<input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label className="field-label">Password<input type="password" autoComplete={mode === "signin" ? "current-password" : "new-password"} minLength={8} required value={password} onChange={e => setPassword(e.target.value)} /></label>
        <button className="button" type="submit" disabled={busy || !configured()}>{busy ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}</button>
      </form>
      <p className="account-switch">{mode === "signin" ? "New to the studio account?" : "Already registered?"} <button type="button" className="account-text-button" onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setError(""); setMessage(""); }}>{mode === "signin" ? "Create an account" : "Sign in"}</button></p>
    </section>}
    {message && <p className="account-message" role="status">{message}</p>}
    {error && <p className="account-error" role="alert">{error}</p>}
    <p className="account-footnote">Your account only displays appointments linked to your signed-in identity. The studio controls customer-record linking and appointment approvals.</p>
  </div>;
}
