"use client";

import { clearCustomerSession } from "@/lib/browser-session";
import { brokerFetch, customerRpc, getBrokerSession, registerCustomerWithBroker, signInWithBroker, signOutWithBroker, type CbbsSession } from "@/lib/cbbs-api";
import { FormEvent, useCallback, useEffect, useState } from "react";

type Session = CbbsSession;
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

function configured() { return true; }


async function currentSession(): Promise<Session | null> {
  try { return await getBrokerSession(); } catch { return null; }
}
async function loadAppointments(_session: Session): Promise<Appointment[]> {
  const data = await customerRpc<Appointment[]>("cbbs_customer_list_appointments", {});
  return Array.isArray(data) ? data : [];
}
function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-ZA", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Johannesburg" }).format(new Date(value));
}

export function CustomerAccount() {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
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
      // Customer account API routes are served by the first-party session broker
      // on the admin hostname. The public website sends customers there before
      // checking a session or issuing any account API requests.
      const hostname = window.location.hostname.toLowerCase();
      if (hostname === "catchybrowsbeautystudio.co.za" || hostname === "www.catchybrowsbeautystudio.co.za") {
        const destination = new URL(window.location.href);
        destination.protocol = "https:";
        destination.hostname = "admin.catchybrowsbeautystudio.co.za";
        destination.port = "";
        destination.hash = "";
        window.location.replace(destination.toString());
        return;
      }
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
        await registerCustomerWithBroker(email.trim(), password, fullName.trim(), phone.trim());
        setMessage("Registration received. Confirm your email address, then sign in. Your verified account will be linked to your customer record automatically; owner action is only needed if the studio has duplicate or conflicting records.");
        setMode("signin"); setPassword(""); setFullName(""); setPhone("");
      } else {
        const next = await signInWithBroker(email.trim(), password);
        clearCustomerSession(); setSession(next); setPassword("");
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
      const response = await brokerFetch("/api/customer/rpc/cbbs_customer_request_appointment_reschedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
  try { await signOutWithBroker(); }
  finally {
    clearCustomerSession();
    setSession(null);
    setAppointments([]);
    setBusy(false);
    setMessage("You have signed out.");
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
      </article>)}</div> : <p className="account-muted">No appointments are currently linked to this account. New requests submitted with this verified email address will appear here after the studio has received them. Existing guest bookings are linked automatically when the email is verified, unless duplicate records need owner review.</p>}
      <p className="account-muted">Appointment changes are reviewed by the studio. Your original booking remains in place until the studio approves a reschedule.</p>
    </section> : <section className="account-panel">
      <p className="eyebrow">Customer access</p><h2>{mode === "signin" ? "Sign in to your account" : "Create your account"}</h2>
      <p className="account-muted">{mode === "signin" ? "View appointments associated with your verified customer account." : "Create a customer profile with the same email address you use for bookings. Confirm your email to activate and link the account."}</p>
      <form className="account-form" onSubmit={submit}>
        {mode === "signup" && <label className="field-label">Full name<input type="text" autoComplete="name" minLength={2} maxLength={160} required value={fullName} onChange={e => setFullName(e.target.value)} /></label>}
        <label className="field-label">Email address<input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
        {mode === "signup" && <label className="field-label">Phone number (optional)<input type="tel" autoComplete="tel" maxLength={24} value={phone} onChange={e => setPhone(e.target.value)} /></label>}
        <label className="field-label">Password<input type="password" autoComplete={mode === "signin" ? "current-password" : "new-password"} minLength={8} required value={password} onChange={e => setPassword(e.target.value)} /></label>
        <button className="button" type="submit" disabled={busy || !configured()}>{busy ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}</button>
      </form>
      <p className="account-switch">{mode === "signin" ? "New to the studio account?" : "Already registered?"} <button type="button" className="account-text-button" onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setError(""); setMessage(""); }}>{mode === "signin" ? "Create an account" : "Sign in"}</button></p>
    </section>}
    {message && <p className="account-message" role="status">{message}</p>}
    {error && <p className="account-error" role="alert">{error}</p>}
    <p className="account-footnote">Your account only displays appointments linked to your verified email identity. Duplicate or conflicting customer records are reviewed by the studio; appointment requests still require owner approval.</p>
  </div>;
}
