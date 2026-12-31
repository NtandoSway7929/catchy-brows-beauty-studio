"use client";

import { clearOwnerSession } from "@/lib/browser-session";
import {
  getBrokerSession,
  getOwnerMfaStatus,
  ownerRpc,
  signInWithBroker,
  signOutWithBroker,
  type CbbsSession,
} from "@/lib/cbbs-api";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  buildOperationalSummaryLine,
  formatCount,
  formatZar,
  parseStudioOverview,
  STUDIO_WORKSPACE_GROUPS,
  type StudioOverviewData,
} from "./studio-overview-model";

type Session = CbbsSession;

async function assertOwnerAal2() {
  const status = await getOwnerMfaStatus();
  if (!status.is_owner || !status.access_granted || status.current_aal !== "aal2") {
    throw new Error("This account does not currently have verified studio owner access.");
  }
}

function formatDateHeading(businessDate: string) {
  const source = businessDate ? new Date(`${businessDate}T12:00:00+02:00`) : new Date();
  return new Intl.DateTimeFormat("en-ZA", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Africa/Johannesburg",
  }).format(source);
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
  const [overview, setOverview] = useState<StudioOverviewData | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    await assertOwnerAal2();
    const raw = await ownerRpc<unknown>("cbbs_owner_studio_overview", {});
    const parsed = parseStudioOverview(raw);
    setOverview(parsed);
    setUpdatedAt(new Date().toISOString());
    setError("");
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const saved = await getBrokerSession();
      if (!active) return;
      if (saved) {
        try {
          await refresh();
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
        void refresh().catch((cause) => {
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
      await assertOwnerAal2();
      clearOwnerSession();
      await refresh();
      setSession(next);
      setPassword("");
    } catch (cause) {
      clearOwnerSession();
      setSession(null);
      setOverview(null);
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      await signOutWithBroker();
    } finally {
      clearOwnerSession();
      setSession(null);
      setOverview(null);
      setUpdatedAt(null);
      setBusy(false);
    }
  }

  async function refreshNow() {
    if (!session || busy) return;
    setBusy(true);
    try {
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not refresh the studio overview.");
    } finally {
      setBusy(false);
    }
  }

  if (!ready) {
    return <div className="studio-dashboard-status" role="status">Checking studio owner access…</div>;
  }

  if (!session) {
    return (
      <div className="account-panel studio-dashboard-access">
        <p className="eyebrow">Owner access</p>
        <h2>Sign in to studio overview</h2>
        <p className="account-muted">
          Sign in with the studio owner account and verified authenticator to review daily operations, financial
          totals, customer activity and pending queues.
        </p>
        {error && <p className="account-error" role="alert">{error}</p>}
        <form className="account-form" onSubmit={signIn}>
          <label className="field-label">Email address
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label className="field-label">Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
          <button className="button" type="submit" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="account-panel studio-dashboard-access">
        <p className="account-muted" role="status">Loading studio overview…</p>
        {error && <p className="account-error" role="alert">{error}</p>}
        <button className="outline-button" type="button" onClick={refreshNow} disabled={busy}>
          Retry
        </button>
      </div>
    );
  }

  const attentionItems = [
    {
      label: "Pending appointment requests",
      count: overview.attention.pending_appointment_requests,
      note: "Awaiting owner review and time confirmation.",
      href: "/studio/appointments",
      action: "Review appointments",
    },
    {
      label: "Pending reschedule requests",
      count: overview.attention.pending_reschedule_requests,
      note: "Customer-proposed time changes awaiting decision.",
      href: "/studio/reschedule-requests",
      action: "Review reschedules",
    },
    {
      label: "Pending event enquiries",
      count: overview.attention.pending_event_enquiries,
      note: "Enquiries awaiting owner assessment or quotation.",
      href: "/studio/events",
      action: "Open event enquiries",
    },
    {
      label: "Accepted event quotes",
      count: overview.attention.accepted_event_quotes_pending_confirmation,
      note: "Accepted by customer; awaiting owner calendar confirmation.",
      href: "/studio/events",
      action: "Confirm event quotes",
    },
    {
      label: "Pending training enquiries and enrolments",
      count: overview.attention.pending_training_enquiries + overview.attention.pending_training_enrolments,
      note: `${formatCount(overview.attention.pending_training_enquiries)} enquiries · ${formatCount(overview.attention.pending_training_enrolments)} enrolments awaiting review.`,
      href: "/studio/training",
      action: "Open training",
    },
    {
      label: "Pending refund reconciliations",
      count: overview.attention.pending_refund_reconciliations,
      note: "Obligations held pending server-side provider verification.",
      href: "/studio/payments",
      action: "Review refunds",
    },
    {
      label: "Unread payment and operational alerts",
      count: overview.attention.unread_owner_alerts,
      note: `${formatCount(overview.attention.unread_payment_alerts)} payment-related · ${formatCount(overview.attention.unread_owner_alerts)} total unread.`,
      href: "/studio/notifications",
      action: "Open alerts",
    },
  ];

  return (
    <div className="studio-overview">
      {/* 1. Owner overview header */}
      <header className="studio-overview-header" aria-label="Owner overview">
        <div className="studio-overview-identity">
          <p className="studio-overview-date">{formatDateHeading(overview.business_date)}</p>
          <p className="studio-overview-summary">{buildOperationalSummaryLine(overview)}</p>
          <p className="studio-overview-meta">
            Signed in as <strong>{session.user?.email || "Studio owner"}</strong> · Last refreshed{" "}
            {formatUpdatedAt(updatedAt)}
          </p>
        </div>
        <div className="studio-overview-controls">
          <button className="outline-button" type="button" onClick={refreshNow} disabled={busy}>
            {busy ? "Refreshing…" : "Refresh overview"}
          </button>
          <button className="outline-button" type="button" onClick={signOut} disabled={busy}>
            Sign out
          </button>
        </div>
      </header>

      {error && <p className="account-error" role="alert">{error}</p>}

      {/* 2. Requires attention */}
      <section className="studio-overview-section" aria-labelledby="overview-attention-heading">
        <div className="studio-overview-section-head">
          <div>
            <p className="eyebrow">Action queues</p>
            <h2 id="overview-attention-heading">Requires attention</h2>
          </div>
          <p className="studio-overview-section-note">
            Live counts across approval queues, reconciliation holds and unread operational alerts.
          </p>
        </div>
        <ul className="studio-overview-attention-list">
          {attentionItems.map((item) => (
            <li
              key={item.label}
              className="studio-overview-attention-row"
              data-active={item.count > 0 ? "true" : "false"}
            >
              <div className="studio-overview-attention-main">
                <span className="studio-overview-attention-count" aria-label={`${formatCount(item.count)} ${item.label}`}>
                  {formatCount(item.count)}
                </span>
                <div>
                  <h3>{item.label}</h3>
                  <p>{item.note}</p>
                </div>
              </div>
              <Link className="studio-overview-inline-link" href={item.href}>
                {item.action}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {/* 3. Today's operations */}
      <section className="studio-overview-section" aria-labelledby="overview-operations-heading">
        <div className="studio-overview-section-head">
          <div>
            <p className="eyebrow">Schedule</p>
            <h2 id="overview-operations-heading">Today&apos;s operations</h2>
          </div>
          <div className="studio-overview-head-links">
            <Link className="studio-overview-inline-link" href="/studio/schedule">Upcoming schedule</Link>
            <Link className="studio-overview-inline-link" href="/studio/calendar">Full calendar</Link>
          </div>
        </div>
        <div className="studio-overview-metrics studio-overview-metrics-4">
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Confirmed today</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.operations.confirmed_appointments_today)}
            </p>
            <p className="studio-overview-metric-note">Confirmed appointments in Johannesburg studio time.</p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Next 7 days</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.operations.upcoming_confirmed_appointments_7d)}
            </p>
            <p className="studio-overview-metric-note">Upcoming confirmed appointments after today.</p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Training commitments</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.operations.upcoming_training_sessions_30d)}
            </p>
            <p className="studio-overview-metric-note">
              Scheduled sessions (30 days) · {formatCount(overview.operations.confirmed_training_enrolments_upcoming)} confirmed enrolments.
            </p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Confirmed events</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.operations.upcoming_confirmed_events_30d)}
            </p>
            <p className="studio-overview-metric-note">Confirmed event bookings in the next 30 days.</p>
          </article>
        </div>
      </section>

      {/* 4. Financial overview */}
      <section className="studio-overview-section" aria-labelledby="overview-financial-heading">
        <div className="studio-overview-section-head">
          <div>
            <p className="eyebrow">Ledger aggregates ({overview.financial.currency})</p>
            <h2 id="overview-financial-heading">Financial overview</h2>
          </div>
          <Link className="studio-overview-inline-link" href="/studio/payments">
            Open payments workspace
          </Link>
        </div>
        <div className="studio-overview-metrics studio-overview-metrics-5">
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Gross payments received</p>
            <p className="studio-overview-metric-value">
              {formatZar(overview.financial.gross_payments_received)}
            </p>
            <p className="studio-overview-metric-note">Settled transactions prior to refunds.</p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Successful refunds</p>
            <p className="studio-overview-metric-value">
              {formatZar(overview.financial.successful_refunds)}
            </p>
            <p className="studio-overview-metric-note">Verified completed refunds deducted from gross.</p>
          </article>
          <article className="studio-overview-metric studio-overview-metric-accent">
            <p className="studio-overview-metric-label">Net retained payments</p>
            <p className="studio-overview-metric-value">
              {formatZar(overview.financial.net_retained_payments)}
            </p>
            <p className="studio-overview-metric-note">Gross received minus successful refunds.</p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Outstanding obligations</p>
            <p className="studio-overview-metric-value">
              {formatZar(overview.financial.outstanding_obligations_total)}
            </p>
            <p className="studio-overview-metric-note">
              Across {formatCount(overview.financial.outstanding_obligations_count)} active obligation
              {overview.financial.outstanding_obligations_count === 1 ? "" : "s"}.
            </p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Payment deadlines</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.financial.deadlines_due_within_7d_count)}
            </p>
            <p className="studio-overview-metric-note">
              Due within 7 days · {formatCount(overview.financial.overdue_deadlines_count)} overdue.
            </p>
          </article>
        </div>
        <p className="studio-overview-footnote">
          Totals are calculated directly from the CBBS payment and refund ledger. Automated PayFast and Yoco gateways
          remain inactive until deployed and enabled.
        </p>
      </section>

      {/* 5. Customer and loyalty activity */}
      <section className="studio-overview-section" aria-labelledby="overview-customers-heading">
        <div className="studio-overview-section-head">
          <div>
            <p className="eyebrow">Directory and retention</p>
            <h2 id="overview-customers-heading">Customer activity</h2>
          </div>
          <div className="studio-overview-head-links">
            <Link className="studio-overview-inline-link" href="/studio/customers">Customer directory</Link>
            <Link className="studio-overview-inline-link" href="/studio/loyalty">Loyalty ledger</Link>
          </div>
        </div>
        <div className="studio-overview-metrics studio-overview-metrics-4">
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Customer directory</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.customers.total_customers)}
            </p>
            <p className="studio-overview-metric-note">
              {formatCount(overview.customers.active_customers)} active ·{" "}
              {formatCount(overview.customers.inactive_customers)} inactive.
            </p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">New customer records</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.customers.new_customers_last_7_days)}
            </p>
            <p className="studio-overview-metric-note">
              Last 7 days · {formatCount(overview.customers.new_customers_last_30_days)} added in last 30 days.
            </p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Active loyalty accounts</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.customers.active_loyalty_accounts)}
            </p>
            <p className="studio-overview-metric-note">
              {formatCount(overview.customers.loyalty_points_earned_30d)} pts earned ·{" "}
              {formatCount(overview.customers.loyalty_points_redeemed_30d)} pts redeemed (30d).
            </p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Loyalty points expiring</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.customers.loyalty_points_expiring_30d)}
            </p>
            <p className="studio-overview-metric-note">Points scheduled to expire within the next 30 days.</p>
          </article>
        </div>
      </section>

      {/* 6. Quick access (grouped workspaces) */}
      <section className="studio-overview-section" aria-labelledby="overview-workspaces-heading">
        <div className="studio-overview-section-head">
          <div>
            <p className="eyebrow">Workspaces</p>
            <h2 id="overview-workspaces-heading">Quick access</h2>
          </div>
          <p className="studio-overview-section-note">
            Every operational tool remains in its dedicated workspace.
          </p>
        </div>
        <div className="studio-overview-directory">
          {STUDIO_WORKSPACE_GROUPS.map((group) => (
            <div className="studio-overview-group" key={group.id}>
              <h3>{group.title}</h3>
              <ul>
                {group.links.map((item) => (
                  <li key={item.href}>
                    <Link href={item.href}>
                      <span className="studio-overview-group-link-label">{item.label}</span>
                      <span className="studio-overview-group-link-desc">{item.description}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
