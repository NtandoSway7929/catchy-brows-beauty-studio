export type ReconciliationOutcomeStatus = "succeeded" | "failed" | "rejected" | "unresolved" | "error";

export type ReconciliationOutcomeEntry = {
  refundId: string;
  providerName: string;
  providerRefundReference: string;
  amount: number;
  currency: string;
  status: ReconciliationOutcomeStatus;
  tone: "ok" | "warn" | "error";
  headline: string;
  detail: string;
  recordedAt: string;
};

export type ReconciliationTargetMeta = {
  refundId: string;
  providerName: string;
  providerRefundReference: string;
  amount: number;
  currency: string;
};

export function buildReconciliationOutcomeEntry(
  target: ReconciliationTargetMeta,
  outcome: { status?: string; limitation?: string },
  recordedAt = new Date().toISOString(),
): ReconciliationOutcomeEntry {
  const rawStatus = (outcome.status ?? "unresolved").toLowerCase();

  if (rawStatus === "succeeded") {
    return {
      ...target,
      status: "succeeded",
      tone: "ok",
      headline: "Refund verified succeeded",
      detail:
        outcome.limitation
        || "Verified with provider. Retained balance, obligation totals, and payment status have been updated.",
      recordedAt,
    };
  }

  if (rawStatus === "failed") {
    return {
      ...target,
      status: "failed",
      tone: "ok",
      headline: "Provider confirmed refund failed",
      detail:
        outcome.limitation
        || "Provider confirmed the refund failed. Retained payment balance was not reduced.",
      recordedAt,
    };
  }

  if (rawStatus === "rejected") {
    return {
      ...target,
      status: "rejected",
      tone: "error",
      headline: "Refund rejected by provider evidence",
      detail:
        outcome.limitation
        || "Provider evidence rejected this refund record. Review the audit log and ledger before taking further action.",
      recordedAt,
    };
  }

  return {
    ...target,
    status: "unresolved",
    tone: "warn",
    headline: "Refund remains unresolved (hold preserved)",
    detail:
      outcome.limitation
      || "Provider verification is currently unavailable or incomplete; refund remains unresolved and the obligation remains on hold.",
    recordedAt,
  };
}

export function buildReconciliationErrorEntry(
  target: ReconciliationTargetMeta,
  message: string,
  recordedAt = new Date().toISOString(),
): ReconciliationOutcomeEntry {
  return {
    ...target,
    status: "error",
    tone: "error",
    headline: "Could not complete provider verification",
    detail: message || "Could not run refund reconciliation.",
    recordedAt,
  };
}

export function prependReconciliationOutcome(
  existing: ReconciliationOutcomeEntry[],
  next: ReconciliationOutcomeEntry,
  maxEntries = 10,
): ReconciliationOutcomeEntry[] {
  const deduped = existing.filter((item) => item.refundId !== next.refundId);
  return [next, ...deduped].slice(0, maxEntries);
}
