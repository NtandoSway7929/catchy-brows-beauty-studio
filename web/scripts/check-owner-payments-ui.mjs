import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workspacePath = path.resolve(
  __dirname,
  "../src/app/studio/payments/owner-payments-workspace.tsx",
);
const helperUrl = new URL(
  "../src/app/studio/payments/reconciliation-status.ts",
  import.meta.url,
);

const workspaceSource = fs.readFileSync(workspacePath, "utf8");

// 1. Static accessibility, persistence, and status-wording invariants on OwnerPaymentsWorkspace.
assert.match(
  workspaceSource,
  /role="status"[\s\S]*?aria-live="polite"[\s\S]*?Recent refund verification outcomes/,
  "OwnerPaymentsWorkspace must render a persistent workspace-level status region with role=status and aria-live=polite.",
);

const loadFnMatch = workspaceSource.match(/const load = useCallback\(async \(\) => \{[\s\S]*?\}, \[\]\);/);
assert.ok(loadFnMatch, "load() callback must exist.");
assert.ok(
  !loadFnMatch[0].includes("setRecentReconciliations"),
  "load() must not clear recentReconciliations when refreshing pendingRefunds.",
);

assert.ok(
  !workspaceSource.includes("reconcile automatically via verified server webhooks"),
  "Payments workspace must not imply live webhooks are already active.",
);
assert.match(
  workspaceSource,
  /remain inactive until the payment Edge Functions and provider\s+credentials are deployed and enabled/i,
  "Payments workspace must clearly state live payment webhooks and verification remain inactive until deployed.",
);

// 2. Runtime behavioral checks on reconciliation-status.ts (Node 22 native TS execution).
const {
  buildReconciliationOutcomeEntry,
  buildReconciliationErrorEntry,
  prependReconciliationOutcome,
} = await import(helperUrl.href);

const target = {
  refundId: "88000000-0000-4000-8000-000000000001",
  providerName: "yoco",
  providerRefundReference: "rf_yoco_200",
  amount: 200,
  currency: "ZAR",
};

const succeeded = buildReconciliationOutcomeEntry(target, {
  status: "succeeded",
  limitation: "Verified approved via Yoco Fetch Refund and List Refunds.",
});
assert.equal(succeeded.status, "succeeded");
assert.equal(succeeded.tone, "ok");
assert.equal(succeeded.providerRefundReference, "rf_yoco_200");

const failed = buildReconciliationOutcomeEntry(target, {
  status: "failed",
  limitation: "Yoco Fetch Refund conclusively confirmed failure.",
});
assert.equal(failed.status, "failed");
assert.equal(failed.tone, "ok");

const rejected = buildReconciliationOutcomeEntry(target, {
  status: "rejected",
  limitation: "Yoco Fetch Refund rejected the refund.",
});
assert.equal(rejected.status, "rejected");
assert.equal(rejected.tone, "error");

const unresolved = buildReconciliationOutcomeEntry(target, {
  status: "unresolved",
  limitation: "Yoco Refunds API JWT is not configured.",
});
assert.equal(unresolved.status, "unresolved");
assert.equal(unresolved.tone, "warn");

const errored = buildReconciliationErrorEntry(target, "Upstream timeout");
assert.equal(errored.status, "error");
assert.equal(errored.tone, "error");

// Verify outcomes persist after pending list refresh and deduplicate cleanly by refundId.
let history = prependReconciliationOutcome([], unresolved);
assert.equal(history.length, 1);
assert.equal(history[0].status, "unresolved");

history = prependReconciliationOutcome(history, succeeded);
assert.equal(history.length, 1);
assert.equal(history[0].status, "succeeded");

history = prependReconciliationOutcome(
  history,
  buildReconciliationOutcomeEntry(
    { ...target, refundId: "88000000-0000-4000-8000-000000000002", providerRefundReference: "rf_yoco_300" },
    { status: "rejected", limitation: "Amount mismatch" },
  ),
);
assert.equal(history.length, 2);
assert.equal(history[0].status, "rejected");
assert.equal(history[1].status, "succeeded");

console.log("OwnerPaymentsWorkspace reconciliation status, persistence, and wording checks passed.");
