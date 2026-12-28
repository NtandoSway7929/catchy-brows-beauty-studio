"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";

type Session = { access_token: string; refresh_token: string; expires_at?: number; user?: { id: string; email?: string } };
type Programme = {
  programme_id: string; slug: string; name: string; description: string | null;
  requirements: string | null; materials_description: string | null;
  includes_starter_kit: boolean; certificate_available: boolean;
  fee_amount: number | string | null; is_published: boolean; is_active: boolean;
};
type TrainingSession = {
  session_id: string; programme_id: string; programme_name: string;
  programme_fee_amount: number | string | null; session_name: string | null;
  scheduled_date: string; starts_at: string | null; ends_at: string | null;
  capacity: number; confirmed_seats: number; reserved_seats: number;
  pending_enrolments: number; missing_allocations: number;
  fee_amount: number | string | null; effective_fee_amount: number | string | null;
  status: "draft" | "scheduled" | "cancelled" | "completed";
};
type Enrolment = {
  enrolment_id: string; session_id: string; programme_name: string;
  session_name: string | null; scheduled_date: string; starts_at: string | null; ends_at: string | null;
  customer_name: string; status: "requested" | "awaiting_review" | "confirmed" | "declined" | "cancelled" | "completed";
  seats_requested: number; customer_message: string | null; owner_response: string | null;
  created_at: string; confirmed_at: string | null; has_active_allocation: boolean;
};
type Workspace = { programmes: Programme[]; sessions: TrainingSession[]; enrolments: Enrolment[] };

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
  try { const value = localStorage.getItem(storageKey); return value ? JSON.parse(value) as Session : null; }
  catch { return null; }
}
async function authRequest(path: string, body?: unknown) {
  const response = await fetch(supabaseUrl + "/auth/v1/" + path, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: anonKey }, body: JSON.stringify(body ?? {}),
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
    const result = await authRequest("token?grant_type=refresh_token", { refresh_token: saved.refresh_token });
    const next = { ...result, expires_at: Math.floor(Date.now() / 1000) + Number(result.expires_in || 3600) } as Session;
    saveSession(next); return next;
  } catch { saveSession(null); return null; }
}
async function assertOwner(session: Session) {
  const query = new URLSearchParams({ select: "user_id", user_id: "eq." + (session.user?.id || ""), role: "eq.owner" });
  const response = await fetch(supabaseUrl + "/rest/v1/user_roles?" + query, {
    headers: { apikey: anonKey, Authorization: "Bearer " + session.access_token },
  });
  if (!response.ok) throw new Error("Could not verify studio access. Please sign in again.");
  const roles = await response.json().catch(() => []);
  if (!Array.isArray(roles) || roles.length !== 1) throw new Error("This account does not have studio owner access.");
}
async function rpc<T>(session: Session, name: string, args: Record<string, unknown>) {
  let active = session;
  const request = (s: Session) => fetch(supabaseUrl + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: anonKey, Authorization: "Bearer " + s.access_token, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  let response = await request(active);
  if (response.status === 401 && active.refresh_token) {
    const refreshed = await authRequest("token?grant_type=refresh_token", { refresh_token: active.refresh_token });
    if (!refreshed.access_token || !refreshed.refresh_token) throw new Error("Your studio session expired. Sign in again.");
    active = { ...refreshed, expires_at: Math.floor(Date.now() / 1000) + Number(refreshed.expires_in || 3600) } as Session;
    saveSession(active); response = await request(active);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.details || data.hint || "The studio operation could not be completed.");
  return { session: active, data: data as T };
}
function studioDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}
function shiftDate(value: string, days: number) {
  const date = new Date(value + "T00:00:00.000Z");
  date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10);
}
function dateTimeInput(value: string | null) {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(value));
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day") + "T" + part("hour") + ":" + part("minute");
}
function dateTimeIso(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error("Enter a valid session start and end time.");
  const wall = new Date(value + ":00.000Z");
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(wall);
  const part = (type: string) => Number(parts.find(item => item.type === type)?.value ?? "0");
  const zoned = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  return new Date(wall.getTime() - (zoned - wall.getTime())).toISOString();
}
function currency(value: number | string | null) {
  if (value === null || value === "") return "Fee not set";
  const amount = Number(value);
  return Number.isFinite(amount) ? new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" }).format(amount) : "Fee not set";
}
function displayDate(value: string) {
  return new Intl.DateTimeFormat("en-ZA", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone }).format(new Date(value + "T12:00:00+02:00"));
}
function displayDateTime(value: string | null) {
  return value ? new Intl.DateTimeFormat("en-ZA", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(value)) : "Time not scheduled";
}
function blankProgramme() {
  return { slug: "", name: "", description: "", requirements: "", materials: "", kit: false, certificate: false, fee: "", published: false, active: true };
}
function blankSession() {
  const date = shiftDate(studioDate(), 14);
  return { programmeId: "", name: "", date, starts: date + "T09:00", ends: date + "T13:00", capacity: "5", fee: "", status: "scheduled" as "draft" | "scheduled" | "cancelled" | "completed" };
}

export function OwnerTrainingWorkspace() {
  const [session, setSession] = useState<Session | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>({ programmes: [], sessions: [], enrolments: [] });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [nowMs, setNowMs] = useState(0);
  const [programmeFormOpen, setProgrammeFormOpen] = useState(false);
  const [programmeId, setProgrammeId] = useState<string | null>(null);
  const [programme, setProgramme] = useState(blankProgramme);
  const [sessionFormOpen, setSessionFormOpen] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionForm, setSessionForm] = useState(blankSession);
  const [saving, setSaving] = useState(false);
  const [workingEnrolment, setWorkingEnrolment] = useState<string | null>(null);
  const [decliningId, setDecliningId] = useState<string | null>(null);
  const [declineText, setDeclineText] = useState("");

  const load = useCallback(async (active: Session) => {
    const from = shiftDate(studioDate(), -30);
    const to = shiftDate(studioDate(), 180);
    const response = await rpc<Workspace>(active, "cbbs_owner_training_workspace", { p_from: from, p_to: to });
    const data = response.data;
    setWorkspace({
      programmes: Array.isArray(data?.programmes) ? data.programmes : [],
      sessions: Array.isArray(data?.sessions) ? data.sessions : [],
      enrolments: Array.isArray(data?.enrolments) ? data.enrolments : [],
    });
    setError("");
    return response.session;
  }, []);
  const refresh = useCallback(async (active: Session) => { await assertOwner(active); return load(active); }, [load]);

  useEffect(() => {
    const updateClock = () => setNowMs(Date.now());
    updateClock();
    const interval = window.setInterval(updateClock, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!configured) { if (mounted) setReady(true); return; }
      const saved = await currentSession();
      if (!mounted) return;
      if (saved) {
        setLoading(true);
        try { const next = await refresh(saved); if (mounted) setSession(next); }
        catch (cause) {
          saveSession(null);
          if (mounted) { setWorkspace({ programmes: [], sessions: [], enrolments: [] }); setError(cause instanceof Error ? cause.message : "Studio access could not be verified."); }
        } finally { if (mounted) setLoading(false); }
      }
      if (mounted) setReady(true);
    })();
    return () => { mounted = false; };
  }, [refresh]);

  useEffect(() => {
    if (!session) return;
    const onFocus = () => {
      if (document.visibilityState === "visible") void refresh(session).then(setSession).catch(cause => setError(cause instanceof Error ? cause.message : "Could not refresh training."));
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => { window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onFocus); };
  }, [session, refresh]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      if (!configured) throw new Error("Studio access is not configured. Contact the site administrator.");
      const result = await authRequest("token?grant_type=password", { email: email.trim(), password });
      if (!result.access_token || !result.refresh_token) throw new Error("Sign-in did not return a valid session.");
      const next = { ...result, expires_at: Math.floor(Date.now() / 1000) + Number(result.expires_in || 3600) } as Session;
      await assertOwner(next);
      const refreshed = await refresh(next); saveSession(refreshed); setSession(refreshed); setPassword("");
    } catch (cause) {
      saveSession(null); setSession(null); setWorkspace({ programmes: [], sessions: [], enrolments: [] });
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
    } finally { setBusy(false); }
  }
  async function signOut() {
    setBusy(true);
    try {
      if (session) await fetch(supabaseUrl + "/auth/v1/logout", { method: "POST", headers: { apikey: anonKey, Authorization: "Bearer " + session.access_token } });
    } finally { saveSession(null); setSession(null); setWorkspace({ programmes: [], sessions: [], enrolments: [] }); setBusy(false); }
  }

  function openProgramme(item?: Programme) {
    if (!item) { setProgrammeId(null); setProgramme(blankProgramme()); }
    else {
      setProgrammeId(item.programme_id);
      setProgramme({
        slug: item.slug, name: item.name, description: item.description ?? "", requirements: item.requirements ?? "",
        materials: item.materials_description ?? "", kit: item.includes_starter_kit, certificate: item.certificate_available,
        fee: item.fee_amount === null ? "" : String(item.fee_amount), published: item.is_published, active: item.is_active,
      });
    }
    setProgrammeFormOpen(true); setNotice(""); setError("");
  }
  async function saveProgramme(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!session || saving) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const fee = programme.fee.trim() === "" ? null : Number(programme.fee);
      if (fee !== null && (!Number.isFinite(fee) || fee < 0)) throw new Error("Enter a valid non-negative programme fee.");
      const editing = Boolean(programmeId);
      const args = {
        ...(editing ? { p_programme_id: programmeId } : {}),
        p_slug: programme.slug.trim(), p_name: programme.name.trim(),
        p_description: programme.description, p_requirements: programme.requirements,
        p_materials_description: programme.materials, p_includes_starter_kit: programme.kit,
        p_certificate_available: programme.certificate, p_fee_amount: fee,
        p_is_published: programme.published, p_is_active: programme.active,
      };
      const result = await rpc<string>(session, editing ? "cbbs_owner_update_training_programme" : "cbbs_owner_create_training_programme", args);
      const next = await refresh(result.session); saveSession(next); setSession(next);
      setProgrammeFormOpen(false); setProgrammeId(null); setNotice(editing ? "Training programme updated." : "Training programme created.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save the training programme."); }
    finally { setSaving(false); }
  }

  function openSession(item?: TrainingSession) {
    if (!item) {
      const defaults = blankSession();
      setSessionId(null); setSessionForm({ ...defaults, programmeId: workspace.programmes.find(p => p.is_active)?.programme_id ?? "" });
    } else {
      setSessionId(item.session_id);
      setSessionForm({
        programmeId: item.programme_id, name: item.session_name ?? "", date: item.scheduled_date,
        starts: dateTimeInput(item.starts_at), ends: dateTimeInput(item.ends_at),
        capacity: String(item.capacity), fee: item.fee_amount === null ? "" : String(item.fee_amount), status: item.status,
      });
    }
    setSessionFormOpen(true); setNotice(""); setError("");
  }
  async function saveTrainingSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!session || saving) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const capacity = Number(sessionForm.capacity);
      if (!Number.isInteger(capacity) || capacity < 1 || capacity > 1000) throw new Error("Capacity must be a whole number between 1 and 1,000.");
      const fee = sessionForm.fee.trim() === "" ? null : Number(sessionForm.fee);
      if (fee !== null && (!Number.isFinite(fee) || fee < 0)) throw new Error("Enter a valid non-negative session fee.");
      if (!sessionForm.date) throw new Error("Select the session date.");
      const starts = sessionForm.starts ? dateTimeIso(sessionForm.starts) : null;
      const ends = sessionForm.ends ? dateTimeIso(sessionForm.ends) : null;
      if (Boolean(starts) !== Boolean(ends)) throw new Error("Enter both the start and end times, or leave both unset.");
      if (starts && ends) {
        if (new Date(ends).getTime() <= new Date(starts).getTime()) throw new Error("The session end must be later than its start.");
        if (dateKeyForIso(starts) !== sessionForm.date) throw new Error("The session start time must fall on the selected Johannesburg date.");
        if (sessionForm.status === "scheduled" && new Date(starts).getTime() <= Date.now()) throw new Error("A scheduled session must start in the future.");
      } else if (sessionForm.status === "scheduled") throw new Error("A scheduled session needs both a start and end time.");

      const editing = Boolean(sessionId);
      if (!editing && !sessionForm.programmeId) throw new Error("Select an active training programme.");
      const args = {
        ...(editing ? { p_session_id: sessionId } : { p_programme_id: sessionForm.programmeId }),
        p_session_name: sessionForm.name, p_scheduled_date: sessionForm.date,
        p_starts_at: starts, p_ends_at: ends, p_capacity: capacity, p_fee_amount: fee,
        p_status: sessionForm.status,
      };
      const result = await rpc<string>(session, editing ? "cbbs_owner_update_training_session" : "cbbs_owner_create_training_session", args);
      const next = await refresh(result.session); saveSession(next); setSession(next);
      setSessionFormOpen(false); setSessionId(null); setNotice(editing ? "Training session updated." : "Training session created.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save the training session."); }
    finally { setSaving(false); }
  }
  async function review(enrolment: Enrolment, action: "confirm" | "decline") {
    if (!session || workingEnrolment) return;
    setWorkingEnrolment(enrolment.enrolment_id); setError(""); setNotice("");
    try {
      const result = action === "confirm"
        ? await rpc<string>(session, "cbbs_owner_confirm_training_enrolment", { p_enrolment_id: enrolment.enrolment_id })
        : await rpc<string>(session, "cbbs_owner_decline_training_enrolment", { p_enrolment_id: enrolment.enrolment_id, p_owner_response: declineText.trim() || null });
      const next = await refresh(result.session); saveSession(next); setSession(next);
      setDecliningId(null); setDeclineText("");
      setNotice(action === "confirm" ? "Enrolment confirmed and seats reserved." : "Enrolment declined.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not review the training enrolment."); }
    finally { setWorkingEnrolment(null); }
  }
  async function complete(enrolment: Enrolment) {
    if (!session || workingEnrolment) return;
    setWorkingEnrolment(enrolment.enrolment_id); setError(""); setNotice("");
    try {
      const result = await rpc<string>(session, "cbbs_owner_complete_booking", { p_booking_type: "training", p_booking_id: enrolment.enrolment_id });
      const next = await refresh(result.session); saveSession(next); setSession(next);
      setNotice("Enrolment marked complete and its reserved calendar seats released.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not complete the enrolment."); }
    finally { setWorkingEnrolment(null); }
  }

  const pending = workspace.enrolments.filter(e => e.status === "requested" || e.status === "awaiting_review");
  const confirmed = workspace.enrolments.filter(e => e.status === "confirmed");
  const history = workspace.enrolments.filter(e => !["requested", "awaiting_review", "confirmed"].includes(e.status));
  const activeProgrammes = workspace.programmes.filter(p => p.is_active);
  const totalConfirmedSeats = workspace.sessions.reduce((n, s) => n + s.confirmed_seats, 0);
  const totalPendingSeats = pending.reduce((n, e) => n + e.seats_requested, 0);
  const editingTrainingSession = sessionId ? workspace.sessions.find(item => item.session_id === sessionId) : undefined;
  const canCancelEditingSession = Boolean(editingTrainingSession &&
    (editingTrainingSession.status === "cancelled" ||
      (editingTrainingSession.confirmed_seats === 0 && editingTrainingSession.pending_enrolments === 0)));
  const canCompleteEditingSession = Boolean(editingTrainingSession?.ends_at &&
    (editingTrainingSession.status === "completed" ||
      (editingTrainingSession.confirmed_seats === 0 &&
       editingTrainingSession.pending_enrolments === 0 &&
       new Date(editingTrainingSession.ends_at).getTime() <= nowMs)));

  if (!ready) return <div className="studio-training-status" role="status">Checking studio access…</div>;
  if (!configured) return <div className="account-panel studio-training-access"><h2>Owner access is not configured</h2><p className="account-muted">The required public Supabase connection values are not available. No training data has been requested.</p></div>;
  if (!session) return (
    <div className="account-panel studio-training-access">
      <p className="eyebrow">Owner access</p><h2>Sign in to manage training</h2>
      <p className="account-muted">Training programmes, sessions and enrolment decisions are restricted to the studio owner.</p>
      {error && <p className="account-error" role="alert">{error}</p>}
      <form className="account-form" onSubmit={signIn}>
        <label className="field-label">Email address<input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required /></label>
        <label className="field-label">Password<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
        <button className="button" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </div>
  );

  return (
    <div className="studio-training">
      <div className="studio-training-toolbar">
        <div><p className="studio-training-owner">{session.user?.email || "Studio owner"}</p><p className="studio-training-window">Sessions from {displayDate(shiftDate(studioDate(), -30))} to {displayDate(shiftDate(studioDate(), 179))}</p></div>
        <div className="studio-training-toolbar-actions">
          <button className="outline-button" type="button" onClick={() => void refresh(session).then(setSession).catch(cause => setError(cause instanceof Error ? cause.message : "Could not refresh training."))} disabled={loading}>Refresh</button>
          <button className="outline-button" type="button" onClick={signOut} disabled={busy}>Sign out</button>
        </div>
      </div>
      {error && <p className="account-error" role="alert">{error}</p>}
      {notice && <p className="studio-training-success" role="status">{notice}</p>}

      <div className="studio-training-metrics">
        <article><span>Active programmes</span><strong>{activeProgrammes.length}</strong></article>
        <article><span>Sessions in range</span><strong>{workspace.sessions.length}</strong></article>
        <article><span>Confirmed seats</span><strong>{totalConfirmedSeats}</strong></article>
        <article><span>Seats requested</span><strong>{totalPendingSeats}</strong></article>
      </div>

      <section className="studio-training-section">
        <div className="studio-training-section-heading"><div><h2>Training programmes</h2><p>Maintain the programme catalogue used when sessions are created.</p></div><button className="button" type="button" onClick={() => openProgramme()} disabled={saving}>Add programme</button></div>
        {programmeFormOpen && (
          <form className="studio-training-form" onSubmit={saveProgramme}>
            <h3>{programmeId ? "Edit training programme" : "Create training programme"}</h3>
            <div className="studio-training-fields">
              <label className="field-label">Programme name<input value={programme.name} maxLength={160} onChange={e => setProgramme(p => ({ ...p, name: e.target.value }))} required /></label>
              <label className="field-label">Slug<input value={programme.slug} maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*" onChange={e => setProgramme(p => ({ ...p, slug: e.target.value }))} required /></label>
              <label className="field-label">Programme fee (ZAR, optional)<input type="number" min="0" step="0.01" value={programme.fee} onChange={e => setProgramme(p => ({ ...p, fee: e.target.value }))} /></label>
              <label className="field-label studio-training-full">Description<textarea rows={3} maxLength={5000} value={programme.description} onChange={e => setProgramme(p => ({ ...p, description: e.target.value }))} /></label>
              <label className="field-label studio-training-full">Requirements<textarea rows={2} maxLength={5000} value={programme.requirements} onChange={e => setProgramme(p => ({ ...p, requirements: e.target.value }))} /></label>
              <label className="field-label studio-training-full">Materials description<textarea rows={2} maxLength={5000} value={programme.materials} onChange={e => setProgramme(p => ({ ...p, materials: e.target.value }))} /></label>
            </div>
            <div className="studio-training-checks">
              <label><input type="checkbox" checked={programme.kit} onChange={e => setProgramme(p => ({ ...p, kit: e.target.checked }))} /> Includes starter kit</label>
              <label><input type="checkbox" checked={programme.certificate} onChange={e => setProgramme(p => ({ ...p, certificate: e.target.checked }))} /> Certificate available</label>
              <label><input type="checkbox" checked={programme.published} onChange={e => setProgramme(p => ({ ...p, published: e.target.checked }))} /> Published</label>
              <label><input type="checkbox" checked={programme.active} onChange={e => setProgramme(p => ({ ...p, active: e.target.checked }))} /> Active</label>
            </div>
            <div className="studio-training-form-actions"><button className="button" type="submit" disabled={saving}>{saving ? "Saving…" : programmeId ? "Save programme" : "Create programme"}</button><button className="outline-button" type="button" onClick={() => { setProgrammeFormOpen(false); setProgrammeId(null); }} disabled={saving}>Cancel</button></div>
          </form>
        )}
        {workspace.programmes.length === 0 ? <p className="studio-training-empty">No programmes are recorded. Create a programme before scheduling a training session.</p> : (
          <ul className="studio-training-programmes">{workspace.programmes.map(p => (
            <li key={p.programme_id} data-active={p.is_active ? "true" : "false"}>
              <div><h3>{p.name}</h3><p>{currency(p.fee_amount)} · {p.is_published ? "Published" : "Unpublished"} · {p.is_active ? "Active" : "Inactive"}</p>{p.description && <p>{p.description}</p>}</div>
              <button className="outline-button" type="button" onClick={() => openProgramme(p)} disabled={saving}>Edit programme</button>
            </li>
          ))}</ul>
        )}
      </section>

      <section className="studio-training-section">
        <div className="studio-training-section-heading"><div><h2>Training sessions</h2><p>Review capacity, confirmed seats, pending requests and reservation integrity.</p></div><button className="button" type="button" onClick={() => openSession()} disabled={saving || activeProgrammes.length === 0}>Add session</button></div>
        {sessionFormOpen && (
          <form className="studio-training-form" onSubmit={saveTrainingSession}>
            <h3>{sessionId ? "Edit training session" : "Create training session"}</h3>
            <div className="studio-training-fields">
              {!sessionId && <label className="field-label">Programme<select value={sessionForm.programmeId} onChange={e => setSessionForm(s => ({ ...s, programmeId: e.target.value }))} required><option value="">Select a programme</option>{activeProgrammes.map(p => <option key={p.programme_id} value={p.programme_id}>{p.name}</option>)}</select></label>}
              <label className="field-label">Session name (optional)<input value={sessionForm.name} maxLength={160} onChange={e => setSessionForm(s => ({ ...s, name: e.target.value }))} /></label>
              <label className="field-label">Date<input type="date" value={sessionForm.date} onChange={e => setSessionForm(s => ({ ...s, date: e.target.value }))} required disabled={Boolean(sessionId && workspace.sessions.find(item => item.session_id === sessionId)?.confirmed_seats)} /></label>
              <label className="field-label">Capacity (seats)<input type="number" min="1" max="1000" step="1" value={sessionForm.capacity} onChange={e => setSessionForm(s => ({ ...s, capacity: e.target.value }))} required /></label>
              <label className="field-label">Starts (Johannesburg time)<input type="datetime-local" value={sessionForm.starts} onChange={e => setSessionForm(s => ({ ...s, starts: e.target.value }))} disabled={Boolean(sessionId && workspace.sessions.find(item => item.session_id === sessionId)?.confirmed_seats)} /></label>
              <label className="field-label">Ends (Johannesburg time)<input type="datetime-local" value={sessionForm.ends} onChange={e => setSessionForm(s => ({ ...s, ends: e.target.value }))} disabled={Boolean(sessionId && workspace.sessions.find(item => item.session_id === sessionId)?.confirmed_seats)} /></label>
              <label className="field-label">Session fee (ZAR, optional)<input type="number" min="0" step="0.01" value={sessionForm.fee} onChange={e => setSessionForm(s => ({ ...s, fee: e.target.value }))} /></label>
              <label className="field-label">Status<select value={sessionForm.status} onChange={e => setSessionForm(s => ({ ...s, status: e.target.value as typeof s.status }))}>{!editingTrainingSession?.confirmed_seats && <option value="draft">Draft</option>}
                  <option value="scheduled">Scheduled</option>
                  {sessionId && canCancelEditingSession && <option value="cancelled">Cancelled</option>}
                  {sessionId && canCompleteEditingSession && <option value="completed">Completed</option>}</select></label>
            </div>
            {sessionId && workspace.sessions.find(item => item.session_id === sessionId)?.confirmed_seats ? <p className="studio-training-note">This session has confirmed enrolments. Its date and time are locked; the database will also prevent reducing capacity below confirmed seats.</p> : <p className="studio-training-note">Scheduled sessions need a matching Johannesburg date and start/end times. Draft sessions may be saved without times.</p>}
            <div className="studio-training-form-actions"><button className="button" type="submit" disabled={saving}>{saving ? "Saving…" : sessionId ? "Save session" : "Create session"}</button><button className="outline-button" type="button" onClick={() => { setSessionFormOpen(false); setSessionId(null); }} disabled={saving}>Cancel</button></div>
          </form>
        )}
        {workspace.sessions.length === 0 ? <p className="studio-training-empty">No sessions fall within the current date window. Create a session to add it to the training calendar.</p> : (
          <ul className="studio-training-sessions">{workspace.sessions.map(item => {
            const remaining = Math.max(0, item.capacity - Math.max(item.confirmed_seats, item.reserved_seats));
            return <li key={item.session_id}>
              <div className="studio-training-session-main">
                <div className="studio-training-session-heading"><h3>{item.session_name || item.programme_name}</h3><span data-state={item.status}>{item.status}</span></div>
                <p>{item.programme_name} · {displayDate(item.scheduled_date)}</p>
                <p>{displayDateTime(item.starts_at)} – {item.ends_at ? displayDateTime(item.ends_at) : "End not set"}</p>
                <p>{item.confirmed_seats} confirmed seats · {item.pending_enrolments} pending requests · {remaining} seats remaining</p>
                <p>Fee: {currency(item.effective_fee_amount)}{item.fee_amount === null ? " (programme fee)" : " (session fee)"}</p>
                {item.missing_allocations > 0 && <p className="studio-training-warning" role="status">{item.missing_allocations} confirmed enrolment(s) lack active seat reservations. Reconcile before relying on remaining capacity.</p>}
              </div>
              <button className="outline-button" type="button" onClick={() => openSession(item)} disabled={saving}>Edit session</button>
            </li>;
          })}</ul>
        )}
      </section>

      <section className="studio-training-section">
        <div className="studio-training-section-heading"><div><h2>Enrolment requests</h2><p>Confirmation reserves seats and applies the existing payment deadline. Requests are never confirmed automatically.</p></div><span className="studio-training-section-count">{pending.length} pending</span></div>
        {pending.length === 0 ? <p className="studio-training-empty">No pending enrolment requests fall within this date window.</p> : (
          <ul className="studio-training-enrolments">{pending.map(item => <li key={item.enrolment_id}>
            <div className="studio-training-enrolment-main">
              <div className="studio-training-session-heading"><h3>{item.customer_name}</h3><span data-state={item.status}>{item.status.replace("_", " ")}</span></div>
              <p>{item.programme_name}{item.session_name ? " · " + item.session_name : ""}</p>
              <p>{displayDate(item.scheduled_date)} · {item.seats_requested} seat(s) requested</p>
              {item.customer_message && <p className="studio-training-message">{item.customer_message}</p>}
              {decliningId === item.enrolment_id && <label className="field-label studio-training-decline-field">Response to customer (optional)<textarea rows={2} maxLength={2000} value={declineText} onChange={e => setDeclineText(e.target.value)} /></label>}
            </div>
            <div className="studio-training-enrolment-actions">
              <button className="button" type="button" onClick={() => void review(item, "confirm")} disabled={Boolean(workingEnrolment)}>{workingEnrolment === item.enrolment_id ? "Processing…" : "Confirm"}</button>
              {decliningId === item.enrolment_id ? <><button className="outline-button" type="button" onClick={() => void review(item, "decline")} disabled={Boolean(workingEnrolment)}>Confirm decline</button><button className="outline-button" type="button" onClick={() => { setDecliningId(null); setDeclineText(""); }}>Cancel</button></> : <button className="outline-button" type="button" onClick={() => { setDecliningId(item.enrolment_id); setDeclineText(""); }} disabled={Boolean(workingEnrolment)}>Decline</button>}
            </div>
          </li>)}</ul>
        )}
      </section>

      <section className="studio-training-section">
        <div className="studio-training-section-heading"><div><h2>Confirmed enrolments</h2><p>Confirmed students and their reserved seat counts. Completed sessions can be closed through the audited completion operation.</p></div><span className="studio-training-section-count">{confirmed.length} confirmed</span></div>
        {confirmed.length === 0 ? <p className="studio-training-empty">No confirmed enrolments fall within this date window.</p> : (
          <ul className="studio-training-enrolments">{confirmed.map(item => <li key={item.enrolment_id}>
            <div className="studio-training-enrolment-main">
              <div className="studio-training-session-heading"><h3>{item.customer_name}</h3><span data-state="confirmed">Confirmed</span></div>
              <p>{item.programme_name}{item.session_name ? " · " + item.session_name : ""}</p>
              <p>{displayDate(item.scheduled_date)} · {item.seats_requested} seat(s) · {item.has_active_allocation ? "Reservation active" : "Reservation missing"}</p>
              {!item.has_active_allocation && <p className="studio-training-warning">This enrolment has no active calendar allocation. Reconcile it before relying on capacity.</p>}
            </div>
            {item.ends_at && new Date(item.ends_at).getTime() <= nowMs && <button className="outline-button" type="button" onClick={() => void complete(item)} disabled={Boolean(workingEnrolment)}>{workingEnrolment === item.enrolment_id ? "Processing…" : "Mark complete"}</button>}
          </li>)}</ul>
        )}
      </section>

      {history.length > 0 && <details className="studio-training-history"><summary>Other enrolments ({history.length})</summary><ul className="studio-training-history-list">{history.map(item => <li key={item.enrolment_id}><strong>{item.customer_name}</strong><span>{item.programme_name} · {displayDate(item.scheduled_date)} · {item.status}</span></li>)}</ul></details>}
      {workspace.sessions.some(item => item.missing_allocations > 0) && <p className="studio-training-warning" role="status">One or more sessions have confirmed enrolments without active seat allocations. Remaining capacity is calculated conservatively until reconciled.</p>}
      <div className="studio-training-footer"><Link className="studio-training-link" href="/studio/calendar">Open studio calendar</Link><Link className="studio-training-link" href="/studio/customers">Open customer directory</Link></div>
      <p className="studio-training-footnote">The workspace shows sessions from 30 days ago through the next 180 days. It omits customer contact and payment transaction details. Session time changes remain blocked by the database when confirmed enrolments exist.</p>
    </div>
  );
}

function dateKeyForIso(value: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}
