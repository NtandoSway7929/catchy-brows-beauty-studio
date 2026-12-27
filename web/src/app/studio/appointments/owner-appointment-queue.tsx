"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

type Session = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user?: { id: string; email?: string };
};
type Customer = { full_name: string; email: string | null; phone: string | null };
type AppointmentItem = {
  service_name_snapshot: string;
  price_label_snapshot: string;
  minimum_amount_snapshot: number;
  maximum_amount_snapshot: number;
  quantity: number;
};
type AppointmentRequest = {
  id: string;
  status: string;
  requested_start_at: string;
  requested_end_at: string | null;
  location_type: string;
  address: string | null;
  customer_message: string | null;
  created_at: string;
  customers: Customer | null;
  appointment_items: AppointmentItem[];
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
async function assertOwner(session: Session) {
  const query = new URLSearchParams({ select: "user_id", user_id: `eq.${session.user?.id || ""}`, role: "eq.owner" });
  const response = await fetch(`${supabaseUrl}/rest/v1/user_roles?${query.toString()}`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}` },
  });
  if (!response.ok) throw new Error("Could not verify studio access. Please sign in again.");
  const roles = await response.json().catch(() => []);
  if (!Array.isArray(roles) || roles.length !== 1) throw new Error("This account does not have studio owner access.");
}
async function loadAppointments(session: Session): Promise<AppointmentRequest[]> {
  const query = new URLSearchParams({
    select: "id,status,requested_start_at,requested_end_at,location_type,address,customer_message,created_at,customers(full_name,email,phone),appointment_items(service_name_snapshot,price_label_snapshot,minimum_amount_snapshot,maximum_amount_snapshot,quantity)",
    status: "in.(requested,awaiting_review)",
    order: "created_at.asc",
  });
  const response = await fetch(`${supabaseUrl}/rest/v1/appointments?${query.toString()}`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}` },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.details || "Could not load appointment requests.");
  return Array.isArray(data) ? data as AppointmentRequest[] : [];
}
function johannesburgDateTime(value: string | null) {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-ZA", {
    timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find(item => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}
function toJohannesburgIso(value: string) {
  // South Africa uses UTC+02:00 year-round.
  return new Date(`${value}:00+02:00`).toISOString();
}
function formatDate(value: string | null) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Johannesburg",
  }).format(new Date(value));
}
function moneyRange(item: AppointmentItem) {
  const min = Number(item.minimum_amount_snapshot);
  const max = Number(item.maximum_amount_snapshot);
  const price = min === max ? `R${min.toFixed(2)}` : `R${min.toFixed(2)}–R${max.toFixed(2)}`;
  return item.quantity > 1 ? `${item.quantity} × ${price}` : price;
}

export function OwnerAppointmentQueue() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [requests, setRequests] = useState<AppointmentRequest[]>([]);
  const [starts, setStarts] = useState<Record<string, string>>({});
  const [ends, setEnds] = useState<Record<string, string>>({});
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refresh = useCallback(async (active: Session) => {
    await assertOwner(active);
    const rows = await loadAppointments(active);
    setRequests(rows);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!configured) { setReady(true); return; }
      const saved = await currentSession();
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
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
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

  async function setSchedule(item: AppointmentRequest) {
    if (!session) return;
    const startValue = starts[item.id] ?? johannesburgDateTime(item.requested_start_at);
    const endValue = ends[item.id] ?? johannesburgDateTime(item.requested_end_at);
    if (!startValue || !endValue) { setError("Set both the agreed start and end times before saving the schedule."); return; }
    let requestedStart: string;
    let requestedEnd: string;
    try {
      requestedStart = toJohannesburgIso(startValue);
      requestedEnd = toJohannesburgIso(endValue);
      if (new Date(requestedEnd).getTime() <= new Date(requestedStart).getTime()) throw new Error("The end time must be after the start time.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Enter a valid date and time.");
      return;
    }

    setWorkingId(item.id); setError(""); setMessage("");
    try {
      const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_set_appointment_schedule`, {
        method: "POST",
        headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          p_appointment_id: item.id,
          p_requested_start_at: requestedStart,
          p_requested_end_at: requestedEnd,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.details || "The appointment schedule could not be saved.");
      await refresh(session);
      setMessage("Appointment window saved. Review the service duration and availability before confirming.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save the appointment window."); }
    finally { setWorkingId(null); }
  }

  async function act(item: AppointmentRequest, action: "confirm" | "decline") {
    if (!session) return;
    setWorkingId(item.id); setError(""); setMessage("");
    try {
      const rpc = action === "confirm" ? "cbbs_owner_confirm_appointment" : "cbbs_owner_decline_appointment";
      const args = action === "confirm"
        ? { p_appointment_id: item.id }
        : { p_appointment_id: item.id, p_owner_response: responses[item.id]?.trim() || null };
      const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${rpc}`, {
        method: "POST",
        headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify(args),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.details || `Could not ${action} this appointment request.`);
      await refresh(session);
      setMessage(action === "confirm"
        ? "Appointment confirmed and calendar time reserved."
        : "Appointment request declined. The decision has been recorded.");
    } catch (e) { setError(e instanceof Error ? e.message : "Appointment action failed."); }
    finally { setWorkingId(null); }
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
        <div><p className="eyebrow">Owner workspace</p><h2>Incoming appointments</h2><p>{session.user?.email}</p></div>
        <button className="outline-button" type="button" onClick={signOut} disabled={busy}>Sign out</button>
      </div>
      {requests.length ? <div className="account-appointments">{requests.map(item => {
        const startValue = starts[item.id] ?? johannesburgDateTime(item.requested_start_at);
        const endValue = ends[item.id] ?? johannesburgDateTime(item.requested_end_at);
        const savedStart = johannesburgDateTime(item.requested_start_at);
        const savedEnd = johannesburgDateTime(item.requested_end_at);
        const canConfirm = Boolean(
          item.requested_end_at && item.appointment_items?.length &&
          startValue === savedStart && endValue === savedEnd
        );
        return <article className="account-appointment" key={item.id}>
          <div>
            <span className="account-status">{item.status.replaceAll("_", " ")}</span>
            <h3>{item.customers?.full_name || "Customer details unavailable"}</h3>
            <p>{item.customers?.email || "No email recorded"}{item.customers?.phone ? ` · ${item.customers.phone}` : ""}</p>
            <p>Request received {formatDate(item.created_at)}</p>
          </div>
          <div className="account-reschedule">
            <strong>Requested appointment window</strong>
            <p>{formatDate(item.requested_start_at)} – {formatDate(item.requested_end_at)}</p>
            <p>Location: {item.location_type.replaceAll("_", " ")}{item.address ? ` · ${item.address}` : ""}</p>
            {item.customer_message && <p>Customer message: {item.customer_message}</p>}
            <strong>Requested services</strong>
            {item.appointment_items?.length ? <ul>{item.appointment_items.map((service,index) =>
              <li key={`${service.service_name_snapshot}-${index}`}>{service.service_name_snapshot} · {moneyRange(service)}{service.price_label_snapshot ? ` · ${service.price_label_snapshot}` : ""}</li>
            )}</ul> : <p>No service items are attached. Add and verify the requested services before confirming.</p>}
          </div>
          <div className="account-reschedule-form">
            <strong>Agreed appointment window</strong>
            <p className="account-muted">Set the final time in South African local time (Africa/Johannesburg). The appointment must begin at least 24 hours from now. Choose an end time based on the actual services requested; no duration is assumed.</p>
            <label className="field-label">Agreed start<input type="datetime-local" value={startValue} onChange={e => setStarts(old => ({ ...old, [item.id]: e.target.value }))} /></label>
            <label className="field-label">Agreed end<input type="datetime-local" value={endValue} onChange={e => setEnds(old => ({ ...old, [item.id]: e.target.value }))} /></label>
            <button className="outline-button" type="button" disabled={workingId === item.id || !startValue || !endValue} onClick={() => setSchedule(item)}>{workingId === item.id ? "Saving…" : "Save agreed times"}</button>
            <label className="field-label">Response to customer (used if declining)
              <textarea rows={2} maxLength={2000} value={responses[item.id] || ""} onChange={e => setResponses(old => ({ ...old, [item.id]: e.target.value }))} />
            </label>
            <div className="inline-links">
              <button className="button" type="button" disabled={workingId === item.id || !canConfirm} onClick={() => act(item, "confirm")}>Confirm appointment</button>
              <button className="outline-button" type="button" disabled={workingId === item.id} onClick={() => act(item, "decline")}>Decline request</button>
            </div>
            {!canConfirm && <p className="account-muted">Confirmation is disabled until the agreed end time and at least one service item are saved. Confirmation also rechecks availability and calendar blocks.</p>}
          </div>
        </article>;
      })}</div> : <div className="empty-state"><h2>No pending appointment requests</h2><p>New requests saved to the CBBS database will appear here. The current public enquiry form still hands requests to WhatsApp/email and does not yet create database appointments.</p></div>}
    </section> : <section className="account-panel">
      <p className="eyebrow">Restricted studio access</p><h2>Owner sign in</h2>
      <p className="account-muted">Only an account assigned the studio owner role can access incoming appointment details or make booking decisions.</p>
      <form className="account-form" onSubmit={signIn}>
        <label className="field-label">Owner email<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label className="field-label">Password<input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></label>
        <button className="button" type="submit" disabled={busy || !configured}>{busy ? "Verifying…" : "Sign in"}</button>
      </form>
    </section>}
    {message && <p className="account-message" role="status">{message}</p>}
    {error && <p className="account-error" role="alert">{error}</p>}
    <p className="account-footnote">Schedule changes, confirmations and declines are checked again by the database against the authenticated owner role. Confirmation reserves the slot only after the database rechecks calendar conflicts. The browser cannot grant access or confirm appointments by itself.</p>
  </div>;
}
