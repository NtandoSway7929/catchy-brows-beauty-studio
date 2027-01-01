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
  totalAttentionItems,
  type StudioOverviewData,
} from "./studio-overview-model";

type Session = CbbsSession;

type TodayAppointment = {
  appointment_id: string;
  scheduled_start_at: string;
  scheduled_end_at: string | null;
  customer_name: string;
  service_summary: string | null;
  location_type: "studio" | "house_call";
  house_call_address: string | null;
};

async function assertOwnerAccess() {
  const status = await getOwnerMfaStatus();
  if (!status.is_owner || !status.access_granted) {
    throw new Error("This account does not have CBBS owner access.");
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

function johannesburgDateKey(iso: string) {
  const parts = new Intl.DateTimeFormat("en-ZA", {
    timeZone: "Africa/Johannesburg",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso));
  const part = (type: string) => parts.find((item) => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function formatTimeRange(start: string, end: string | null) {
  const fmt = new Intl.DateTimeFormat("en-ZA", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Africa/Johannesburg",
  });
  const startText = fmt.format(new Date(start));
  return end ? `${startText}–${fmt.format(new Date(end))}` : startText;
}

export function StudioOperationalDashboard() {
  const [session, setSession] = useState<Session | null>(null);
  const [overview, setOverview] = useState<StudioOverviewData | null>(null);
  const [todayBookings, setTodayBookings] = useState<TodayAppointment[]>([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    await assertOwnerAccess();
    const [raw, upcoming] = await Promise.all([
      ownerRpc<unknown>("cbbs_owner_studio_overview", {}),
      ownerRpc<TodayAppointment[]>("cbbs_owner_upcoming_confirmed_appointments", {
        p_limit: 12,
        p_offset: 0,
      }).catch(() => [] as TodayAppointment[]),
    ]);
    const parsed = parseStudioOverview(raw);
    setOverview(parsed);
    const todayKey = parsed.business_date || johannesburgDateKey(new Date().toISOString());
    const rows = Array.isArray(upcoming) ? upcoming : [];
    setTodayBookings(
      rows.filter((item) => johannesburgDateKey(item.scheduled_start_at) === todayKey),
    );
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
          if (active) {
            setError(cause instanceof Error ? cause.message : "Studio access could not be verified.");
          }
        }
      }
      if (active) setReady(true);
    })();
    return () => {
      active = false;
    };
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
      await assertOwnerAccess();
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
      setTodayBookings([]);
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
    return (
      <div className="studio-dashboard-status" role="status">
        Checking studio owner access…
      </div>
    );
  }

  if (!session) {
    return (
      <div className="account-panel studio-dashboard-access">
        <h2>Sign in to your studio dashboard</h2>
        <p className="account-muted">
          Use your Catchy Brows owner email and password to manage bookings, customers and payments.
        </p>
        {error && (
          <p className="account-error" role="alert">
            {error}
          </p>
        )}
        <form className="account-form" onSubmit={signIn}>
          <label className="field-label">
            Email address
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label className="field-label">
            Password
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
        <p className="account-muted" role="status">
          Loading your studio overview…
        </p>
        {error && (
          <p className="account-error" role="alert">
            {error}
          </p>
        )}
        <button className="outline-button" type="button" onClick={refreshNow} disabled={busy}>
          Try again
        </button>
      </div>
    );
  }

  const attentionTotal = totalAttentionItems(overview);

  const attentionItems = [
    {
      label: "New appointment requests",
      count: overview.attention.pending_appointment_requests,
      note: "Waiting for your review and time confirmation.",
      href: "/studio/appointments",
      action: "Review requests",
    },
    {
      label: "Reschedule requests",
      count: overview.attention.pending_reschedule_requests,
      note: "Customers asking to move a confirmed booking.",
      href: "/studio/reschedule-requests",
      action: "Review changes",
    },
    {
      label: "New event enquiries",
      count: overview.attention.pending_event_enquiries,
      note: "Group or occasion enquiries waiting for a reply or quote.",
      href: "/studio/events",
      action: "Open enquiries",
    },
    {
      label: "Accepted event quotes",
      count: overview.attention.accepted_event_quotes_pending_confirmation,
      note: "Quotes accepted by customers, ready to confirm on your calendar.",
      href: "/studio/events",
      action: "Confirm bookings",
    },
    {
      label: "Training enquiries and enrolments",
      count:
        overview.attention.pending_training_enquiries +
        overview.attention.pending_training_enrolments,
      note: `${formatCount(overview.attention.pending_training_enquiries)} enquiries and ${formatCount(overview.attention.pending_training_enrolments)} enrolments waiting for review.`,
      href: "/studio/training",
      action: "Open training",
    },
    {
      label: "Refunds waiting for confirmation",
      count: overview.attention.pending_refund_reconciliations,
      note: "Refunds waiting for payment-provider verification.",
      href: "/studio/payments",
      action: "Check refunds",
    },
    {
      label: "Unread notifications",
      count: overview.attention.unread_owner_alerts,
      note: `${formatCount(overview.attention.unread_payment_alerts)} payment updates and ${formatCount(overview.attention.unread_owner_alerts)} unread alerts in total.`,
      href: "/studio/notifications",
      action: "View messages",
    },
  ];

  const quickActions = [
    { label: "Review appointment requests", href: "/studio/appointments" },
    { label: "View upcoming schedule", href: "/studio/schedule" },
    { label: "Block off calendar time", href: "/studio/calendar" },
    { label: "Record a payment", href: "/studio/payments" },
  ];

  return (
    <div className="studio-overview">
      {/* 1. Welcome and today's overview */}
      <header className="studio-overview-header" aria-label="Today's summary">
        <div className="studio-overview-identity">
          <p className="studio-overview-date">{formatDateHeading(overview.business_date)}</p>
          <p className="studio-overview-summary">{buildOperationalSummaryLine(overview)}</p>
          <p className="studio-overview-meta">
            Signed in as <strong>{session.user?.email || "Studio owner"}</strong> · Updated{" "}
            {formatUpdatedAt(updatedAt)}
          </p>
        </div>
        <div className="studio-overview-controls">
          <button className="outline-button" type="button" onClick={refreshNow} disabled={busy}>
            {busy ? "Refreshing…" : "Refresh"}
          </button>
          <button className="outline-button" type="button" onClick={signOut} disabled={busy}>
            Sign out
          </button>
        </div>
      </header>

      {error && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}

      {/* Quick actions */}
      <nav className="studio-quick-bar" aria-label="Common tasks">
        <span className="studio-quick-label">Quick actions</span>
        <div className="studio-quick-links">
          {quickActions.map((item) => (
            <Link key={item.href} href={item.href} className="studio-quick-link">
              {item.label}
            </Link>
          ))}
        </div>
      </nav>

      {/* 2. Needs your attention */}
      <section className="studio-overview-section" aria-labelledby="overview-attention-heading">
        <div className="studio-overview-section-head">
          <div>
            <h2 id="overview-attention-heading">Needs your attention</h2>
            <p className="studio-overview-section-note">
              {attentionTotal === 0
                ? "Everything is up to date. Nothing is waiting for your decision right now."
                : "Items waiting for your review or confirmation."}
            </p>
          </div>
        </div>
        <ul className="studio-overview-attention-list">
          {attentionItems.map((item) => (
            <li
              key={item.label}
              className="studio-overview-attention-row"
              data-active={item.count > 0 ? "true" : "false"}
            >
              <div className="studio-overview-attention-main">
                <span
                  className="studio-overview-attention-count"
                  aria-label={`${formatCount(item.count)} ${item.label}`}
                >
                  {formatCount(item.count)}
                </span>
                <div>
                  <h3>{item.label}</h3>
                  <p>{item.note}</p>
                </div>
              </div>
              <Link
                className={
                  item.count > 0
                    ? "button studio-overview-row-btn"
                    : "outline-button studio-overview-row-btn"
                }
                href={item.href}
              >
                {item.action}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {/* 3. Today's appointments & Coming up */}
      <section className="studio-overview-section" aria-labelledby="overview-operations-heading">
        <div className="studio-overview-section-head">
          <div>
            <h2 id="overview-operations-heading">Today and coming up</h2>
            <p className="studio-overview-section-note">
              Confirmed bookings, training sessions and events on your schedule.
            </p>
          </div>
          <div className="studio-overview-head-links">
            <Link className="studio-overview-inline-link" href="/studio/schedule">
              View full schedule
            </Link>
            <Link className="studio-overview-inline-link" href="/studio/calendar">
              Open calendar
            </Link>
          </div>
        </div>

        <div className="studio-today-panel">
          <div className="studio-today-head">
            <h3>Today’s confirmed appointments</h3>
            <span className="studio-today-count">
              {formatCount(overview.operations.confirmed_appointments_today)} today
            </span>
          </div>
          {todayBookings.length > 0 ? (
            <ul className="studio-today-list">
              {todayBookings.map((booking) => (
                <li key={booking.appointment_id} className="studio-today-item">
                  <span className="studio-today-time">
                    {formatTimeRange(booking.scheduled_start_at, booking.scheduled_end_at)}
                  </span>
                  <div className="studio-today-info">
                    <strong>{booking.customer_name}</strong>
                    <span>
                      {booking.service_summary || "Confirmed appointment"} ·{" "}
                      {booking.location_type === "house_call"
                        ? booking.house_call_address
                          ? `House call (${booking.house_call_address})`
                          : "House call"
                        : "At the studio"}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="studio-today-empty">
              {overview.operations.confirmed_appointments_today > 0
                ? "Open your upcoming schedule to view today's confirmed appointments."
                : "No confirmed appointments scheduled for today."}
            </p>
          )}
        </div>

        <div className="studio-overview-metrics studio-overview-metrics-3">
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Next 7 days</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.operations.upcoming_confirmed_appointments_7d)}
            </p>
            <p className="studio-overview-metric-note">
              Confirmed appointments coming up after today.
            </p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Upcoming training</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.operations.upcoming_training_sessions_30d)}
            </p>
            <p className="studio-overview-metric-note">
              Sessions in the next 30 days ({formatCount(overview.operations.confirmed_training_enrolments_upcoming)} confirmed seats).
            </p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Confirmed events</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.operations.upcoming_confirmed_events_30d)}
            </p>
            <p className="studio-overview-metric-note">
              Event bookings scheduled in the next 30 days.
            </p>
          </article>
        </div>
      </section>

      {/* 4. Business overview (Money & Customers) */}
      <section className="studio-overview-section" aria-labelledby="overview-financial-heading">
        <div className="studio-overview-section-head">
          <div>
            <h2 id="overview-financial-heading">Money summary</h2>
            <p className="studio-overview-section-note">
              Recorded payments, completed refunds and balances still due ({overview.financial.currency}).
            </p>
          </div>
          <Link className="studio-overview-inline-link" href="/studio/payments">
            Open payments and refunds
          </Link>
        </div>
        <div className="studio-overview-metrics studio-overview-metrics-4">
          <article className="studio-overview-metric studio-overview-metric-accent">
            <p className="studio-overview-metric-label">Net kept</p>
            <p className="studio-overview-metric-value">
              {formatZar(overview.financial.net_retained_payments)}
            </p>
            <p className="studio-overview-metric-note">
              Total received ({formatZar(overview.financial.gross_payments_received)}) minus refunds ({formatZar(overview.financial.successful_refunds)}).
            </p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Payments still due</p>
            <p className="studio-overview-metric-value">
              {formatZar(overview.financial.outstanding_obligations_total)}
            </p>
            <p className="studio-overview-metric-note">
              Across {formatCount(overview.financial.outstanding_obligations_count)} unpaid or part-paid booking
              {overview.financial.outstanding_obligations_count === 1 ? "" : "s"}.
            </p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Due within 7 days</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.financial.deadlines_due_within_7d_count)}
            </p>
            <p className="studio-overview-metric-note">
              Payment deadlines coming up ({formatCount(overview.financial.overdue_deadlines_count)} overdue).
            </p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Completed refunds</p>
            <p className="studio-overview-metric-value">
              {formatZar(overview.financial.successful_refunds)}
            </p>
            <p className="studio-overview-metric-note">
              Verified refunds already returned to customers.
            </p>
          </article>
        </div>
        <p className="studio-overview-footnote">
          Online PayFast and Yoco payment gateways remain inactive until enabled; cash and manual EFT payments can be recorded in Payments and refunds.
        </p>
      </section>

      <section className="studio-overview-section" aria-labelledby="overview-customers-heading">
        <div className="studio-overview-section-head">
          <div>
            <h2 id="overview-customers-heading">Customers and loyalty</h2>
            <p className="studio-overview-section-note">
              Your saved customer list and reward points activity.
            </p>
          </div>
          <div className="studio-overview-head-links">
            <Link className="studio-overview-inline-link" href="/studio/customers">
              Customer directory
            </Link>
            <Link className="studio-overview-inline-link" href="/studio/loyalty">
              Loyalty
            </Link>
          </div>
        </div>
        <div className="studio-overview-metrics studio-overview-metrics-4">
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Total customers</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.customers.total_customers)}
            </p>
            <p className="studio-overview-metric-note">
              {formatCount(overview.customers.active_customers)} active,{" "}
              {formatCount(overview.customers.inactive_customers)} inactive.
            </p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">New customers (7 days)</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.customers.new_customers_last_7_days)}
            </p>
            <p className="studio-overview-metric-note">
              {formatCount(overview.customers.new_customers_last_30_days)} added in the last 30 days.
            </p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Loyalty members</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.customers.active_loyalty_accounts)}
            </p>
            <p className="studio-overview-metric-note">
              {formatCount(overview.customers.loyalty_points_earned_30d)} pts earned,{" "}
              {formatCount(overview.customers.loyalty_points_redeemed_30d)} pts redeemed (30 days).
            </p>
          </article>
          <article className="studio-overview-metric">
            <p className="studio-overview-metric-label">Points expiring soon</p>
            <p className="studio-overview-metric-value">
              {formatCount(overview.customers.loyalty_points_expiring_30d)}
            </p>
            <p className="studio-overview-metric-note">
              Reward points set to expire in the next 30 days.
            </p>
          </article>
        </div>
      </section>
    </div>
  );
}
