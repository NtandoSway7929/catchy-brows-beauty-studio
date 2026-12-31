"use client";

import { clearOwnerSession } from "@/lib/browser-session";
import { brokerFetch, getBrokerSession, getOwnerMfaStatus, signInWithBroker, signOutWithBroker, type CbbsSession } from "@/lib/cbbs-api";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";

type Session = CbbsSession;

type DashboardSummary = {
  pending_appointment_requests: number;
  pending_reschedule_requests: number;
  customer_records_added_last_7_days: number;
  pending_event_enquiries: number;
  accepted_event_quotes_pending_confirmation: number;
  unread_payment_alerts: number;
  unread_owner_alerts: number;
};

const configured = true;


async function currentSession(): Promise<Session | null> {
  return getBrokerSession();
}

async function assertOwner(_session: Session) {
  const status = await getOwnerMfaStatus();
  if (!status.is_owner || !status.access_granted || status.current_aal !== "aal2") {
    throw new Error("This account does not currently have verified studio owner access.");
  }
}

function countValue(value: unknown, field: string) {
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error(`The dashboard returned an invalid ${field} count. Refresh the page or contact the site administrator.`);
  }
  return count;
}

async function loadSummary(_session: Session): Promise<DashboardSummary> {
  const response = await brokerFetch("/api/owner/rpc/cbbs_owner_operational_dashboard_summary", {
    method: "POST",
    body: "{}",
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error("Could not load the studio overview.");
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") {
    throw new Error("The studio overview did not return a summary. Refresh the page.");
  }
  const values = row as Record<string, unknown>;
  return {
    pending_appointment_requests: countValue(values.pending_appointment_requests, "appointment request"),
    pending_reschedule_requests: countValue(values.pending_reschedule_requests, "reschedule request"),
    customer_records_added_last_7_days: countValue(values.customer_records_added_last_7_days, "customer activity"),
    pending_event_enquiries: countValue(values.pending_event_enquiries, "event enquiry"),
    accepted_event_quotes_pending_confirmation: countValue(values.accepted_event_quotes_pending_confirmation, "accepted event quote"),
    unread_payment_alerts: countValue(values.unread_payment_alerts, "payment alert"),
    unread_owner_alerts: countValue(values.unread_owner_alerts, "owner alert"),
  };
}

function formatCount(value: number) {
  return new Intl.NumberFormat("en-ZA").format(value);
}

function formatUpdatedAt(value: string | null) {
  if (!value) return "Not refreshed yet";
  return new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Johannesburg",
  }).format(new Date(value));
}

export function StudioOperationalDashboard() {
  const [session, setSession] = useState<Session | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const refresh = useCallback(async (active: Session) => {
    await assertOwner(active);
    const next = await loadSummary(active);
    setSummary(next);
    setUpdatedAt(new Date().toISOString());
    setError("");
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
        try {
          await refresh(saved);
          if (active) setSession(saved);
        } catch (cause) {
          clearOwnerSession();
          if (active) setError(cause instanceof Error ? cause.message : "Studio access could not be verified.");
        }
      }
      if (active) setReady(true);
    })();
    return () => { active = false; };
  }, [refresh]);

  useEffect(() => {
    if (!session) return;
    const refreshOnFocus = () => {
      if (document.visibilityState === "visible") {
        void refresh(session).catch((cause) => {
          setError(cause instanceof Error ? cause.message : "Could not refresh the studio overview.");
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
    try {
      
      const next = await signInWithBroker(email.trim(), password);
      await assertOwner(next);
      clearOwnerSession();
      await refresh(next);
      setSession(next);
      setPassword("");
    } catch (cause) {
      clearOwnerSession();
      setSession(null);
      setSummary(null);
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
  setBusy(true);
  try { await signOutWithBroker(); }
  finally {
    clearOwnerSession();
    setSession(null);
    setSummary(null);
    setUpdatedAt(null);
    setBusy(false);
  }
}

  async function refreshNow() {
    if (!session || busy) return;
    setBusy(true);
    try {
      await refresh(session);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not refresh the studio overview.");
    } finally {
      setBusy(false);
    }
  }

  if (!ready) {
    return <div className="studio-dashboard-status" role="status">Checking studio access…</div>;
  }

  if (!configured) {
    return (
      <div className="account-panel studio-dashboard-access">
        <h2>Owner access is not configured</h2>
        <p className="account-muted">The required public Supabase connection values are not available in this website build. No dashboard data has been requested.</p>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="account-panel studio-dashboard-access">
        <p className="eyebrow">Owner access</p>
        <h2>Sign in to your workspace</h2>
        <p className="account-muted">Use the studio owner account to review appointments, customer activity and operational alerts.</p>
        {error && <p className="account-error" role="alert">{error}</p>}
        <form className="account-form" onSubmit={signIn}>
          <label className="field-label">Email address
            <input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </label>
          <label className="field-label">Password
            <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
          </label>
          <button className="button" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="account-panel studio-dashboard-access">
        <p className="account-muted" role="status">Loading the operational overview…</p>
        {error && <p className="account-error" role="alert">{error}</p>}
        <button className="outline-button" type="button" onClick={refreshNow} disabled={busy}>Retry</button>
      </div>
    );
  }

  const cards = [
    {
      label: "Appointment requests",
      count: summary.pending_appointment_requests,
      description: "Requests waiting for the studio to set a time and confirm or decline.",
      href: "/studio/appointments",
      action: "Review appointment requests",
    },
    {
      label: "Event enquiries",
      count: summary.pending_event_enquiries,
      description: "Event requests waiting for owner review. An enquiry is not a quote or booking.",
      href: "/studio/events",
      action: "Review event enquiries",
    },
    {
      label: "Event quotes awaiting confirmation",
      count: summary.accepted_event_quotes_pending_confirmation,
      description: "Customers have accepted these quotes. The owner must still confirm availability and reserve the event.",
      href: "/studio/events",
      action: "Confirm accepted event quotes",
    },
    {
      label: "Reschedule requests",
      count: summary.pending_reschedule_requests,
      description: "Customer-proposed changes awaiting owner approval.",
      href: "/studio/reschedule-requests",
      action: "Review reschedule requests",
    },
    {
      label: "Customer records added",
      count: summary.customer_records_added_last_7_days,
      suffix: "Last 7 days",
      description: "New customer records created in the past seven days; this is not a paying-customer count.",
      href: "/studio/customers",
      action: "Open customer directory",
    },
    {
      label: "Unread payment alerts",
      count: summary.unread_payment_alerts,
      description: "Unacknowledged internal payment-related alerts. Reading an alert does not change a payment status.",
      href: "/studio/notifications",
      action: "Open owner alerts",
    },
    {
      label: "Unread owner alerts",
      count: summary.unread_owner_alerts,
      description: "Internal operational alerts that have not yet been acknowledged.",
      href: "/studio/notifications",
      action: "Open notification inbox",
    },
  ];

  return (
    <div className="studio-dashboard">
      <div className="studio-dashboard-controls">
        <div>
          <p className="studio-dashboard-owner">{session.user?.email || "Studio owner"}</p>
          <p className="studio-dashboard-updated">Last refreshed: {formatUpdatedAt(updatedAt)}</p>
        </div>
        <div className="studio-dashboard-actions">
          <button className="outline-button" type="button" onClick={refreshNow} disabled={busy}>
            {busy ? "Refreshing…" : "Refresh overview"}
          </button>
          <button className="outline-button" type="button" onClick={signOut} disabled={busy}>Sign out</button>
        </div>
      </div>
      {error && <p className="account-error" role="alert">{error}</p>}
      <div className="studio-dashboard-grid">
        {cards.map((card) => (
          <article className="studio-dashboard-card" key={card.label}>
            <p className="studio-dashboard-card-label">{card.label}</p>
            <p className="studio-dashboard-card-count" aria-label={`${formatCount(card.count)} ${card.label}`}>
              {formatCount(card.count)}
            </p>
            {"suffix" in card && card.suffix && <p className="studio-dashboard-card-suffix">{card.suffix}</p>}
            <p className="studio-dashboard-card-description">{card.description}</p>
            <Link className="studio-dashboard-card-link" href={card.href}>{card.action}</Link>
          </article>
        ))}
      </div>
      <p className="studio-dashboard-footnote">This overview is read-only. Appointment decisions remain in their dedicated queues. Payment gateway work and payment actions remain paused.</p>
    </div>
  );
}
