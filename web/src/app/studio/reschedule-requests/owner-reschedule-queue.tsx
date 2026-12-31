"use client";

import { clearOwnerSession } from "@/lib/browser-session";
import { brokerFetch, getBrokerSession, getOwnerMfaStatus, signInWithBroker, signOutWithBroker, type CbbsSession } from "@/lib/cbbs-api";
import { FormEvent, useCallback, useEffect, useState } from "react";

type Session = CbbsSession;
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

const configured = true;



async function getCurrentSession(): Promise<Session | null> {
  return getBrokerSession();
}
async function assertOwner(_session: Session) {
  const status = await getOwnerMfaStatus();
  if (!status.is_owner || !status.access_granted || status.current_aal !== "aal2") {
    throw new Error("This account does not currently have verified studio owner access.");
  }
}
async function loadQueue(_session: Session): Promise<RescheduleRequest[]> {
  const response = await brokerFetch("/api/owner/rpc/cbbs_owner_list_appointment_reschedule_requests", {
    method: "POST",
    body: "{}",
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error("Could not load reschedule requests.");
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
          clearOwnerSession();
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
      
      const next = await signInWithBroker(email.trim(), password);
      await assertOwner(next);
      clearOwnerSession(); setSession(next); setPassword("");
      await refresh(next);
      setMessage("Studio access verified.");
    } catch (e) {
      clearOwnerSession(); setSession(null);
      setError(e instanceof Error ? e.message : "Could not sign in.");
    } finally { setBusy(false); }
  }

  async function review(item: RescheduleRequest, decision: "approved" | "declined") {
    if (!session) return;
    setReviewing(item.request_id); setError(""); setMessage("");
    try {
      const response = await brokerFetch(`/api/owner/rpc/cbbs_owner_review_appointment_reschedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
    await signOutWithBroker();
  } finally {
    clearOwnerSession();
    setSession(null);
    setRequests([]);
    setBusy(false);
    setMessage("You have signed out.");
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
