export type StudioOverviewData = {
  generated_at: string;
  business_date: string;
  attention: {
    pending_appointment_requests: number;
    pending_reschedule_requests: number;
    pending_event_enquiries: number;
    accepted_event_quotes_pending_confirmation: number;
    pending_training_enquiries: number;
    pending_training_enrolments: number;
    pending_refund_reconciliations: number;
    unread_payment_alerts: number;
    unread_owner_alerts: number;
  };
  operations: {
    confirmed_appointments_today: number;
    upcoming_confirmed_appointments_7d: number;
    upcoming_training_sessions_30d: number;
    confirmed_training_enrolments_upcoming: number;
    upcoming_confirmed_events_30d: number;
  };
  financial: {
    currency: string;
    gross_payments_received: number;
    successful_refunds: number;
    net_retained_payments: number;
    outstanding_obligations_total: number;
    outstanding_obligations_count: number;
    deadlines_due_within_7d_count: number;
    overdue_deadlines_count: number;
  };
  customers: {
    total_customers: number;
    active_customers: number;
    inactive_customers: number;
    new_customers_last_7_days: number;
    new_customers_last_30_days: number;
    active_loyalty_accounts: number;
    loyalty_points_earned_30d: number;
    loyalty_points_redeemed_30d: number;
    loyalty_points_expiring_30d: number;
  };
};

export type WorkspaceGroup = {
  id: string;
  title: string;
  links: Array<{ label: string; href: string; description: string }>;
};

export const STUDIO_WORKSPACE_GROUPS: WorkspaceGroup[] = [
  {
    id: "bookings",
    title: "Bookings",
    links: [
      { label: "Appointment requests", href: "/studio/appointments", description: "Review, confirm or decline new requests" },
      { label: "Upcoming appointments", href: "/studio/schedule", description: "Confirmed bookings in time order" },
      { label: "Calendar", href: "/studio/calendar", description: "Weekly view and blocked-off times" },
      { label: "Reschedule requests", href: "/studio/reschedule-requests", description: "Requests to change a booking time" },
    ],
  },
  {
    id: "customers",
    title: "Customers",
    links: [
      { label: "Customer directory", href: "/studio/customers", description: "Contact details, visit history and notes" },
      { label: "Customer accounts", href: "/studio/customer-accounts", description: "Link verified customer accounts" },
      { label: "Loyalty", href: "/studio/loyalty", description: "Reward points earned and redeemed" },
    ],
  },
  {
    id: "training-events",
    title: "Training and events",
    links: [
      { label: "Training", href: "/studio/training", description: "Enquiries, courses, sessions and seats" },
      { label: "Event enquiries and quotes", href: "/studio/events", description: "Group requests, quotes and bookings" },
    ],
  },
  {
    id: "payments",
    title: "Money",
    links: [
      { label: "Payments and refunds", href: "/studio/payments", description: "Payments still due, cash or EFT, and refunds" },
    ],
  },
  {
    id: "services",
    title: "Services",
    links: [
      { label: "Services and pricing", href: "/studio/services", description: "Treatments, prices and menu visibility" },
    ],
  },
  {
    id: "messages",
    title: "Messages",
    links: [
      { label: "Notifications", href: "/studio/notifications", description: "Booking, training and payment alerts" },
    ],
  },
  {
    id: "settings",
    title: "Studio settings",
    links: [
      { label: "Business settings and history", href: "/studio/audit", description: "Studio rules and activity history" },
      { label: "Owner access", href: "/studio/security", description: "Sign in and manage owner access" },
    ],
  },
];

function nonNegInt(value: unknown, field: string): number {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new Error(`Invalid studio overview integer for ${field}.`);
  }
  return num;
}

function nonNegMoney(value: unknown, field: string): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`Invalid studio overview currency amount for ${field}.`);
  }
  return Number(num.toFixed(2));
}

function asRecord(value: unknown, section: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Missing studio overview section: ${section}.`);
  }
  return value as Record<string, unknown>;
}

export function parseStudioOverview(raw: unknown): StudioOverviewData {
  const root = asRecord(Array.isArray(raw) ? raw[0] : raw, "root");
  const attention = asRecord(root.attention, "attention");
  const operations = asRecord(root.operations, "operations");
  const financial = asRecord(root.financial, "financial");
  const customers = asRecord(root.customers, "customers");

  const generatedAt = typeof root.generated_at === "string" && root.generated_at.trim()
    ? root.generated_at.trim()
    : new Date().toISOString();
  const businessDate = typeof root.business_date === "string" && root.business_date.trim()
    ? root.business_date.trim()
    : "";

  return {
    generated_at: generatedAt,
    business_date: businessDate,
    attention: {
      pending_appointment_requests: nonNegInt(attention.pending_appointment_requests, "pending_appointment_requests"),
      pending_reschedule_requests: nonNegInt(attention.pending_reschedule_requests, "pending_reschedule_requests"),
      pending_event_enquiries: nonNegInt(attention.pending_event_enquiries, "pending_event_enquiries"),
      accepted_event_quotes_pending_confirmation: nonNegInt(
        attention.accepted_event_quotes_pending_confirmation,
        "accepted_event_quotes_pending_confirmation",
      ),
      pending_training_enquiries: nonNegInt(attention.pending_training_enquiries, "pending_training_enquiries"),
      pending_training_enrolments: nonNegInt(attention.pending_training_enrolments, "pending_training_enrolments"),
      pending_refund_reconciliations: nonNegInt(
        attention.pending_refund_reconciliations,
        "pending_refund_reconciliations",
      ),
      unread_payment_alerts: nonNegInt(attention.unread_payment_alerts, "unread_payment_alerts"),
      unread_owner_alerts: nonNegInt(attention.unread_owner_alerts, "unread_owner_alerts"),
    },
    operations: {
      confirmed_appointments_today: nonNegInt(operations.confirmed_appointments_today, "confirmed_appointments_today"),
      upcoming_confirmed_appointments_7d: nonNegInt(
        operations.upcoming_confirmed_appointments_7d,
        "upcoming_confirmed_appointments_7d",
      ),
      upcoming_training_sessions_30d: nonNegInt(
        operations.upcoming_training_sessions_30d,
        "upcoming_training_sessions_30d",
      ),
      confirmed_training_enrolments_upcoming: nonNegInt(
        operations.confirmed_training_enrolments_upcoming,
        "confirmed_training_enrolments_upcoming",
      ),
      upcoming_confirmed_events_30d: nonNegInt(
        operations.upcoming_confirmed_events_30d,
        "upcoming_confirmed_events_30d",
      ),
    },
    financial: {
      currency: typeof financial.currency === "string" && financial.currency.trim()
        ? financial.currency.trim().toUpperCase()
        : "ZAR",
      gross_payments_received: nonNegMoney(financial.gross_payments_received, "gross_payments_received"),
      successful_refunds: nonNegMoney(financial.successful_refunds, "successful_refunds"),
      net_retained_payments: nonNegMoney(financial.net_retained_payments, "net_retained_payments"),
      outstanding_obligations_total: nonNegMoney(
        financial.outstanding_obligations_total,
        "outstanding_obligations_total",
      ),
      outstanding_obligations_count: nonNegInt(
        financial.outstanding_obligations_count,
        "outstanding_obligations_count",
      ),
      deadlines_due_within_7d_count: nonNegInt(
        financial.deadlines_due_within_7d_count,
        "deadlines_due_within_7d_count",
      ),
      overdue_deadlines_count: nonNegInt(financial.overdue_deadlines_count, "overdue_deadlines_count"),
    },
    customers: {
      total_customers: nonNegInt(customers.total_customers, "total_customers"),
      active_customers: nonNegInt(customers.active_customers, "active_customers"),
      inactive_customers: nonNegInt(customers.inactive_customers, "inactive_customers"),
      new_customers_last_7_days: nonNegInt(customers.new_customers_last_7_days, "new_customers_last_7_days"),
      new_customers_last_30_days: nonNegInt(customers.new_customers_last_30_days, "new_customers_last_30_days"),
      active_loyalty_accounts: nonNegInt(customers.active_loyalty_accounts, "active_loyalty_accounts"),
      loyalty_points_earned_30d: nonNegInt(customers.loyalty_points_earned_30d, "loyalty_points_earned_30d"),
      loyalty_points_redeemed_30d: nonNegInt(customers.loyalty_points_redeemed_30d, "loyalty_points_redeemed_30d"),
      loyalty_points_expiring_30d: nonNegInt(customers.loyalty_points_expiring_30d, "loyalty_points_expiring_30d"),
    },
  };
}

export function totalAttentionItems(overview: StudioOverviewData): number {
  const a = overview.attention;
  return (
    a.pending_appointment_requests
    + a.pending_reschedule_requests
    + a.pending_event_enquiries
    + a.accepted_event_quotes_pending_confirmation
    + a.pending_training_enquiries
    + a.pending_training_enrolments
    + a.pending_refund_reconciliations
    + a.unread_owner_alerts
  );
}

export function buildOperationalSummaryLine(overview: StudioOverviewData): string {
  const attentionTotal = totalAttentionItems(overview);
  const todayCount = overview.operations.confirmed_appointments_today;
  const attentionPart = attentionTotal === 0
    ? "All attention queues are clear"
    : `${attentionTotal} item${attentionTotal === 1 ? "" : "s"} requiring review`;
  const todayPart = todayCount === 0
    ? "no confirmed appointments scheduled for today"
    : `${todayCount} confirmed appointment${todayCount === 1 ? "" : "s"} scheduled for today`;
  return `${attentionPart}; ${todayPart}.`;
}

export function formatZar(amount: number): string {
  return `R${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat("en-ZA").format(value);
}
