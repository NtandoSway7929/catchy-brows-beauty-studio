import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pagePath = path.resolve(__dirname, "../src/app/studio/page.tsx");
const dashboardPath = path.resolve(__dirname, "../src/app/studio/studio-operational-dashboard.tsx");
const modelUrl = new URL("../src/app/studio/studio-overview-model.ts", import.meta.url);

const pageSource = fs.readFileSync(pagePath, "utf8");
const dashboardSource = fs.readFileSync(dashboardPath, "utf8");

// 1. Ensure /studio/page.tsx no longer renders the old horizontal inline-links button bar.
assert.ok(
  !pageSource.includes('className="inline-links"'),
  "/studio/page.tsx must not render a long horizontal row of inline navigation buttons.",
);

// 2. Ensure dashboard uses the trusted owner RPC and password-session owner-role check.
assert.ok(
  dashboardSource.includes('ownerRpc<unknown>("cbbs_owner_studio_overview"'),
  "StudioOperationalDashboard must load aggregates via ownerRpc('cbbs_owner_studio_overview').",
);
assert.ok(
  dashboardSource.includes("getOwnerMfaStatus"),
  "StudioOperationalDashboard must verify the assigned owner role through the session broker.",
);
const authGatePath = path.resolve(__dirname, "../src/app/studio/studio-auth-gate.tsx");
const authGateSource = fs.readFileSync(authGatePath, "utf8");
assert.ok(
  authGateSource.includes("status.is_owner && status.access_granted"),
  "StudioAuthGate must allow the assigned owner after password sign-in.",
);
assert.ok(
  !authGateSource.includes('status.current_aal === "aal2"'),
  "StudioAuthGate must not require AAL2 for owner access.",
);

// 3. Runtime checks on studio-overview-model.ts (zero-data, refund math, invalid data, workspace coverage).
const {
  parseStudioOverview,
  totalAttentionItems,
  buildOperationalSummaryLine,
  formatZar,
  STUDIO_WORKSPACE_GROUPS,
} = await import(modelUrl.href);

const zeroPayload = {
  generated_at: "2026-12-31T00:00:00.000Z",
  business_date: "2026-12-31",
  attention: {
    pending_appointment_requests: 0,
    pending_reschedule_requests: 0,
    pending_event_enquiries: 0,
    accepted_event_quotes_pending_confirmation: 0,
    pending_training_enquiries: 0,
    pending_training_enrolments: 0,
    pending_refund_reconciliations: 0,
    unread_payment_alerts: 0,
    unread_owner_alerts: 0,
  },
  operations: {
    confirmed_appointments_today: 0,
    upcoming_confirmed_appointments_7d: 0,
    upcoming_training_sessions_30d: 0,
    confirmed_training_enrolments_upcoming: 0,
    upcoming_confirmed_events_30d: 0,
  },
  financial: {
    currency: "ZAR",
    gross_payments_received: 0,
    successful_refunds: 0,
    net_retained_payments: 0,
    outstanding_obligations_total: 0,
    outstanding_obligations_count: 0,
    deadlines_due_within_7d_count: 0,
    overdue_deadlines_count: 0,
  },
  customers: {
    total_customers: 0,
    active_customers: 0,
    inactive_customers: 0,
    new_customers_last_7_days: 0,
    new_customers_last_30_days: 0,
    active_loyalty_accounts: 0,
    loyalty_points_earned_30d: 0,
    loyalty_points_redeemed_30d: 0,
    loyalty_points_expiring_30d: 0,
  },
};

const parsedZero = parseStudioOverview(zeroPayload);
assert.equal(totalAttentionItems(parsedZero), 0);
assert.equal(
  buildOperationalSummaryLine(parsedZero),
  "All attention queues are clear; no confirmed appointments scheduled for today.",
);
assert.equal(formatZar(parsedZero.financial.net_retained_payments), "R0.00");

// Partial + full refund financial figures
const parsedActive = parseStudioOverview({
  ...zeroPayload,
  attention: {
    ...zeroPayload.attention,
    pending_appointment_requests: 2,
    pending_refund_reconciliations: 1,
  },
  operations: {
    ...zeroPayload.operations,
    confirmed_appointments_today: 3,
  },
  financial: {
    ...zeroPayload.financial,
    gross_payments_received: 1500,
    successful_refunds: 700,
    net_retained_payments: 800,
    outstanding_obligations_total: 700,
    outstanding_obligations_count: 2,
  },
});
assert.equal(totalAttentionItems(parsedActive), 3);
assert.equal(
  buildOperationalSummaryLine(parsedActive),
  "3 items requiring review; 3 confirmed appointments scheduled for today.",
);
assert.equal(parsedActive.financial.gross_payments_received, 1500);
assert.equal(parsedActive.financial.successful_refunds, 700);
assert.equal(parsedActive.financial.net_retained_payments, 800);

// Negative values fail closed
assert.throws(() => parseStudioOverview({
  ...zeroPayload,
  financial: { ...zeroPayload.financial, net_retained_payments: -10 },
}));

// Every existing studio workspace route is reachable from Quick Access groups
const requiredRoutes = [
  "/studio/schedule",
  "/studio/calendar",
  "/studio/appointments",
  "/studio/reschedule-requests",
  "/studio/customers",
  "/studio/customer-accounts",
  "/studio/loyalty",
  "/studio/training",
  "/studio/events",
  "/studio/payments",
  "/studio/services",
  "/studio/notifications",
  "/studio/audit",
  "/studio/security",
];
const linkedRoutes = new Set(
  STUDIO_WORKSPACE_GROUPS.flatMap((group) => group.links.map((item) => item.href)),
);
for (const route of requiredRoutes) {
  assert.ok(linkedRoutes.has(route), `Quick Access must link to existing workspace ${route}.`);
}

console.log("Studio Overview dashboard model, workspace coverage, and boundary checks passed.");
