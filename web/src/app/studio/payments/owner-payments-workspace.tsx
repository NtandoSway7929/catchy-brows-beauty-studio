"use client";

import { ownerRpc, reconcilePendingRefund } from "@/lib/cbbs-api";
import { FormEvent, useCallback, useEffect, useState } from "react";

type ObligationRow = {
  id: string;
  obligation_type: string;
  description: string;
  required_amount: number;
  gross_paid_amount?: number;
  refunded_amount?: number;
  paid_amount: number;
  outstanding_amount: number;
  currency: string;
  due_at: string | null;
  created_at: string;
};

type TransactionRow = {
  id: string;
  method: string;
  provider_name: string | null;
  provider_transaction_reference: string | null;
  amount: number;
  refunded_amount?: number;
  retained_amount?: number;
  currency: string;
  status: string;
  created_at: string;
};

type RefundRow = {
  id: string;
  payment_transaction_id: string;
  provider_name: string;
  provider_refund_reference: string;
  amount: number;
  currency: string;
  status: string;
  provider_completed_at: string | null;
  reconciliation_note: string | null;
  created_at: string;
};

type PendingRefundRow = {
  refund_id: string;
  payment_transaction_id: string;
  provider_name: string;
  provider_refund_reference: string;
  original_payment_reference: string | null;
  original_payment_amount: number;
  cumulative_succeeded_refunds: number;
  refund_amount: number;
  reported_refundable_amount: number | null;
  currency: string;
  status: string;
  reconciliation_note: string | null;
  provider_verified_status: string | null;
  created_at: string;
};

type PaymentsResponse = {
  obligations: ObligationRow[];
  transactions: TransactionRow[];
  refunds: RefundRow[];
};

export function OwnerPaymentsWorkspace() {
  const [data, setData] = useState<PaymentsResponse>({ obligations: [], transactions: [], refunds: [] });
  const [pendingRefunds, setPendingRefunds] = useState<PendingRefundRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [selectedObligation, setSelectedObligation] = useState<ObligationRow | null>(null);
  const [method, setMethod] = useState<"cash" | "eft" | "other_manual">("eft");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);
  const [reconcileFeedback, setReconcileFeedback] = useState<Record<string, { tone: "ok" | "warn" | "error"; text: string }>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [result, pending] = await Promise.all([
        ownerRpc<PaymentsResponse>("cbbs_owner_list_payments", { p_limit: 50 }),
        ownerRpc<PendingRefundRow[]>("cbbs_owner_list_pending_refunds", { p_limit: 50 }),
      ]);
      setData({
        obligations: Array.isArray(result?.obligations) ? result.obligations : [],
        transactions: Array.isArray(result?.transactions) ? result.transactions : [],
        refunds: Array.isArray(result?.refunds) ? result.refunds : [],
      });
      setPendingRefunds(Array.isArray(pending) ? pending : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load payment records.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [result, pending] = await Promise.all([
          ownerRpc<PaymentsResponse>("cbbs_owner_list_payments", { p_limit: 50 }),
          ownerRpc<PendingRefundRow[]>("cbbs_owner_list_pending_refunds", { p_limit: 50 }),
        ]);
        if (active) {
          setData({
            obligations: Array.isArray(result?.obligations) ? result.obligations : [],
            transactions: Array.isArray(result?.transactions) ? result.transactions : [],
            refunds: Array.isArray(result?.refunds) ? result.refunds : [],
          });
          setPendingRefunds(Array.isArray(pending) ? pending : []);
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load payment records.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  async function handleReconcileRefund(refundId: string) {
    setReconcilingId(refundId);
    setError("");
    try {
      const outcome = await reconcilePendingRefund(refundId);
      if (outcome.status === "succeeded") {
        setReconcileFeedback((prev) => ({
          ...prev,
          [refundId]: { tone: "ok", text: "Verified succeeded with provider. Retained balance and payment status updated." },
        }));
      } else if (outcome.status === "failed") {
        setReconcileFeedback((prev) => ({
          ...prev,
          [refundId]: { tone: "ok", text: "Provider confirmed refund failed. Retained balance was not reduced." },
        }));
      } else if (outcome.status === "rejected") {
        setReconcileFeedback((prev) => ({
          ...prev,
          [refundId]: { tone: "error", text: outcome.limitation || "Provider evidence rejected this refund record." },
        }));
      } else {
        setReconcileFeedback((prev) => ({
          ...prev,
          [refundId]: {
            tone: "warn",
            text: outcome.limitation || "Provider verification is currently unavailable; refund remains unresolved and the obligation remains on hold.",
          },
        }));
      }
      await load();
    } catch (cause) {
      setReconcileFeedback((prev) => ({
        ...prev,
        [refundId]: {
          tone: "error",
          text: cause instanceof Error ? cause.message : "Could not run refund reconciliation.",
        },
      }));
    } finally {
      setReconcilingId(null);
    }
  }

  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedObligation) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await ownerRpc("cbbs_owner_record_manual_payment", {
        p_obligation_id: selectedObligation.id,
        p_method: method,
        p_amount: Number(amount),
        p_reference: reference.trim() || null,
        p_note: note.trim() || null,
      });
      setStatus("Manual payment recorded and allocated.");
      setSelectedObligation(null);
      setAmount("");
      setReference("");
      setNote("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record manual payment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="studio-dashboard">
      <div className="studio-dashboard-controls">
        <p className="account-muted">PayFast and Yoco sandbox/live transactions and refunds reconcile automatically via verified server webhooks; balances reflect net retained amounts after successful refunds.</p>
        <button className="outline-button" type="button" onClick={() => void load()} disabled={loading}>
          {loading ? "Loading…" : "Refresh payments"}
        </button>
      </div>
      {error && <p className="account-error" role="alert">{error}</p>}
      {status && <p className="account-message" role="status">{status}</p>}

      {selectedObligation && (
        <form className="account-panel account-form" onSubmit={recordPayment}>
          <h2>Record manual payment</h2>
          <p className="account-muted">{selectedObligation.description} — Outstanding: R{Number(selectedObligation.outstanding_amount).toFixed(2)}</p>
          <label className="field-label">Payment method
            <select value={method} onChange={(e) => setMethod(e.target.value as "cash" | "eft" | "other_manual")}>
              {selectedObligation.obligation_type === "appointment" && <option value="cash">Cash (appointments only)</option>}
              <option value="eft">Manual EFT</option>
              <option value="other_manual">Other verified manual payment</option>
            </select>
          </label>
          <label className="field-label">Amount (ZAR)
            <input type="number" step="0.01" min="0.01" max={selectedObligation.outstanding_amount} value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </label>
          <label className="field-label">Reference (optional)
            <input type="text" value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
          <label className="field-label">Note (optional)
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="inline-links">
            <button className="button" type="submit" disabled={busy}>{busy ? "Recording…" : "Record payment"}</button>
            <button className="outline-button" type="button" onClick={() => setSelectedObligation(null)}>Cancel</button>
          </div>
        </form>
      )}

      <h2>Payment obligations ({data.obligations.length})</h2>
      {!data.obligations.length ? (
        <p className="empty-state">No payment obligations recorded yet.</p>
      ) : (
        <div className="studio-dashboard-grid">
          {data.obligations.map((ob) => (
            <article className="studio-dashboard-card" key={ob.id}>
              <p className="studio-dashboard-card-label">{ob.obligation_type}</p>
              <h3>{ob.description}</h3>
              <p className="studio-dashboard-card-description">
                Required: R{Number(ob.required_amount).toFixed(2)} · Net retained: R{Number(ob.paid_amount).toFixed(2)} · Outstanding: R{Number(ob.outstanding_amount).toFixed(2)}
              </p>
              {Number(ob.refunded_amount ?? 0) > 0 && (
                <p className="account-footnote">
                  Gross allocated: R{Number(ob.gross_paid_amount ?? ob.paid_amount).toFixed(2)} · Refunded: R{Number(ob.refunded_amount).toFixed(2)}
                </p>
              )}
              {ob.due_at && <p className="account-footnote">Deadline: {new Date(ob.due_at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg" })}</p>}
              {Number(ob.outstanding_amount) > 0 && (
                <button
                  className="outline-button"
                  type="button"
                  onClick={() => {
                    setSelectedObligation(ob);
                    setMethod(ob.obligation_type === "appointment" ? "cash" : "eft");
                    setAmount(String(ob.outstanding_amount));
                  }}
                >
                  Record manual payment
                </button>
              )}
            </article>
          ))}
        </div>
      )}

      <h2>Recent payment transactions ({data.transactions.length})</h2>
      {!data.transactions.length ? (
        <p className="empty-state">No payment transactions recorded yet.</p>
      ) : (
        <div className="studio-dashboard-grid">
          {data.transactions.map((tx) => (
            <article className="studio-dashboard-card" key={tx.id}>
              <p className="studio-dashboard-card-label">{tx.method} · {tx.status}</p>
              <h3>R{Number(tx.amount).toFixed(2)} {tx.currency}</h3>
              <p className="studio-dashboard-card-description">
                Retained: R{Number(tx.retained_amount ?? tx.amount).toFixed(2)}
                {Number(tx.refunded_amount ?? 0) > 0 ? ` · Refunded: R${Number(tx.refunded_amount).toFixed(2)}` : ""}
              </p>
              <p className="account-footnote">Ref: {tx.provider_transaction_reference || "Manual"}</p>
            </article>
          ))}
        </div>
      )}

      {pendingRefunds.length > 0 && (
        <>
          <h2>Pending refund reconciliations ({pendingRefunds.length})</h2>
          <p className="account-muted">Obligations linked to pending or unresolved refunds are held until verified server-side against the payment provider. Refund amounts and provider references cannot be edited manually.</p>
          <div className="studio-dashboard-grid">
            {pendingRefunds.map((pr) => (
              <article className="studio-dashboard-card" key={pr.refund_id}>
                <p className="studio-dashboard-card-label">{pr.provider_name} · {pr.status}</p>
                <h3>R{Number(pr.refund_amount).toFixed(2)} {pr.currency}</h3>
                <p className="studio-dashboard-card-description">
                  Original payment: R{Number(pr.original_payment_amount).toFixed(2)} · Prior succeeded refunds: R{Number(pr.cumulative_succeeded_refunds).toFixed(2)}
                  {pr.reported_refundable_amount !== null ? ` · Reported refundable: R${Number(pr.reported_refundable_amount).toFixed(2)}` : ""}
                </p>
                <p className="account-footnote">Refund ref: {pr.provider_refund_reference} · Payment ref: {pr.original_payment_reference || "N/A"}</p>
                {pr.reconciliation_note && <p className="account-footnote">{pr.reconciliation_note}</p>}
                {reconcileFeedback[pr.refund_id] && (
                  <p
                    className={reconcileFeedback[pr.refund_id].tone === "error" ? "account-error" : "account-message"}
                    role="status"
                  >
                    {reconcileFeedback[pr.refund_id].text}
                  </p>
                )}
                <button
                  className="outline-button"
                  type="button"
                  disabled={reconcilingId !== null}
                  onClick={() => void handleReconcileRefund(pr.refund_id)}
                >
                  {reconcilingId === pr.refund_id ? "Verifying with provider…" : "Verify with provider"}
                </button>
              </article>
            ))}
          </div>
        </>
      )}

      <h2>Refund ledger ({data.refunds.length})</h2>
      {!data.refunds.length ? (
        <p className="empty-state">No payment refunds recorded.</p>
      ) : (
        <div className="studio-dashboard-grid">
          {data.refunds.map((rf) => (
            <article className="studio-dashboard-card" key={rf.id}>
              <p className="studio-dashboard-card-label">{rf.provider_name} · {rf.status}</p>
              <h3>R{Number(rf.amount).toFixed(2)} {rf.currency}</h3>
              <p className="account-footnote">Refund ref: {rf.provider_refund_reference}</p>
              {rf.reconciliation_note && <p className="account-footnote">{rf.reconciliation_note}</p>}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
