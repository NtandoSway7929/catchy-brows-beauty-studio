"use client";

import { ownerRpc } from "@/lib/cbbs-api";
import { FormEvent, useCallback, useEffect, useState } from "react";

type LoyaltyAccountRow = {
  loyalty_account_id: string;
  customer_id: string;
  customer_name: string;
  customer_email: string | null;
  customer_phone: string | null;
  customer_status: string;
  current_balance: number;
  lifetime_earned: number;
  lifetime_redeemed: number;
  lifetime_expired: number;
  expiring_within_30_days: number;
};

export function OwnerLoyaltyWorkspace() {
  const [accounts, setAccounts] = useState<LoyaltyAccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [txType, setTxType] = useState<"earn" | "redeem" | "adjust">("earn");
  const [points, setPoints] = useState("10");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await ownerRpc<LoyaltyAccountRow[]>("cbbs_owner_list_loyalty_accounts", { p_limit: 100 });
      setAccounts(Array.isArray(data) ? data : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load loyalty accounts.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await ownerRpc<LoyaltyAccountRow[]>("cbbs_owner_list_loyalty_accounts", { p_limit: 100 });
        if (active) setAccounts(Array.isArray(data) ? data : []);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load loyalty accounts.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  async function recordEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await ownerRpc("cbbs_owner_record_loyalty_transaction", {
        p_customer_id: customerId.trim(),
        p_transaction_type: txType,
        p_points: Number(points),
        p_reference_note: note.trim() || null,
        p_source_type: "manual",
      });
      setStatus("Loyalty ledger entry recorded.");
      setNote("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record loyalty entry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="studio-dashboard">
      <div className="studio-dashboard-controls">
        <p className="account-muted">Customer reward points are tracked automatically from each recorded entry.</p>
        <button className="outline-button" type="button" onClick={() => void load()} disabled={loading}>
          {loading ? "Loading…" : "Refresh points"}
        </button>
      </div>
      {error && <p className="account-error" role="alert">{error}</p>}
      {status && <p className="account-message" role="status">{status}</p>}

      <form className="account-panel account-form" onSubmit={recordEntry}>
        <h2>Add or redeem reward points</h2>
        <label className="field-label">Customer ID
          <input type="text" value={customerId} onChange={(e) => setCustomerId(e.target.value)} placeholder="Select a customer below or paste from Customer directory" required />
        </label>
        <label className="field-label">Transaction type
          <select value={txType} onChange={(e) => setTxType(e.target.value as "earn" | "redeem" | "adjust")}>
            <option value="earn">Earn rewards (12-month expiry)</option>
            <option value="redeem">Redeem rewards</option>
            <option value="adjust">Manual adjustment</option>
          </select>
        </label>
        <label className="field-label">Points
          <input type="number" value={points} onChange={(e) => setPoints(e.target.value)} required />
        </label>
        <label className="field-label">Reference note
          <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason or booking reference" />
        </label>
        <button className="button" type="submit" disabled={busy}>{busy ? "Recording…" : "Record entry"}</button>
      </form>

      {!accounts.length ? (
        <p className="empty-state">No loyalty accounts have transactions yet.</p>
      ) : (
        <div className="studio-dashboard-grid">
          {accounts.map((acc) => (
            <article className="studio-dashboard-card" key={acc.loyalty_account_id}>
              <p className="studio-dashboard-card-label">{acc.customer_status}</p>
              <h3>{acc.customer_name}</h3>
              <p className="studio-dashboard-card-count">{acc.current_balance} pts</p>
              <p className="studio-dashboard-card-description">
                Earned: {acc.lifetime_earned} · Redeemed: {acc.lifetime_redeemed} · Expired: {acc.lifetime_expired}
              </p>
              {acc.expiring_within_30_days > 0 && (
                <p className="account-footnote">Expiring within 30 days: {acc.expiring_within_30_days} pts</p>
              )}
              <button className="outline-button" type="button" onClick={() => setCustomerId(acc.customer_id)}>
                Select customer
              </button>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
