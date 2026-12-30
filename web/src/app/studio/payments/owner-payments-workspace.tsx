"use client";

import { ownerRpc } from "@/lib/cbbs-api";
import { FormEvent, useCallback, useEffect, useState } from "react";

type ObligationRow = {
  id: string;
  obligation_type: string;
  description: string;
  required_amount: number;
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
  currency: string;
  status: string;
  created_at: string;
};

type PaymentsResponse = {
  obligations: ObligationRow[];
  transactions: TransactionRow[];
};

export function OwnerPaymentsWorkspace() {
  const [data, setData] = useState<PaymentsResponse>({ obligations: [], transactions: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [selectedObligation, setSelectedObligation] = useState<ObligationRow | null>(null);
  const [method, setMethod] = useState<"cash" | "eft" | "other_manual">("eft");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await ownerRpc<PaymentsResponse>("cbbs_owner_list_payments", { p_limit: 50 });
      setData({
        obligations: Array.isArray(result?.obligations) ? result.obligations : [],
        transactions: Array.isArray(result?.transactions) ? result.transactions : [],
      });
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
        const result = await ownerRpc<PaymentsResponse>("cbbs_owner_list_payments", { p_limit: 50 });
        if (active) {
          setData({
            obligations: Array.isArray(result?.obligations) ? result.obligations : [],
            transactions: Array.isArray(result?.transactions) ? result.transactions : [],
          });
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load payment records.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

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
        <p className="account-muted">PayFast and Yoco sandbox/live transactions reconcile automatically via verified server webhooks; cash and manual EFT can be recorded below.</p>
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
                Required: R{Number(ob.required_amount).toFixed(2)} · Paid: R{Number(ob.paid_amount).toFixed(2)} · Outstanding: R{Number(ob.outstanding_amount).toFixed(2)}
              </p>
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
              <p className="account-footnote">Ref: {tx.provider_transaction_reference || "Manual"}</p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
