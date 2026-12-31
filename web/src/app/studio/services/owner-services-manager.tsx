"use client";

import { ownerRpc } from "@/lib/cbbs-api";
import { FormEvent, useCallback, useEffect, useState } from "react";

type ServiceRow = {
  service_id: string;
  category_name: string;
  slug: string;
  name: string;
  description: string | null;
  is_active: boolean;
  requires_deposit: boolean;
  deposit_percentage: number | null;
  price_label: string | null;
  minimum_amount: number | null;
  maximum_amount: number | null;
  currency: string | null;
};

export function OwnerServicesManager() {
  const [services, setServices] = useState<ServiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState<ServiceRow | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [priceLabel, setPriceLabel] = useState("");
  const [minAmount, setMinAmount] = useState("");
  const [maxAmount, setMaxAmount] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await ownerRpc<ServiceRow[]>("cbbs_owner_list_services_catalogue");
      setServices(Array.isArray(data) ? data : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load studio services.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await ownerRpc<ServiceRow[]>("cbbs_owner_list_services_catalogue");
        if (active) setServices(Array.isArray(data) ? data : []);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load studio services.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  function startEdit(row: ServiceRow) {
    setEditing(row);
    setName(row.name);
    setDescription(row.description ?? "");
    setIsActive(row.is_active);
    setPriceLabel(row.price_label ?? "");
    setMinAmount(row.minimum_amount !== null ? String(row.minimum_amount) : "");
    setMaxAmount(row.maximum_amount !== null ? String(row.maximum_amount) : "");
    setStatus("");
    setError("");
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await ownerRpc("cbbs_owner_update_service", {
        p_service_id: editing.service_id,
        p_name: name.trim(),
        p_description: description.trim() || null,
        p_is_active: isActive,
        p_price_label: priceLabel.trim() || null,
        p_minimum_amount: minAmount ? Number(minAmount) : null,
        p_maximum_amount: maxAmount ? Number(maxAmount) : null,
      });
      setStatus(`Updated "${name.trim()}".`);
      setEditing(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save service update.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="studio-dashboard">
      <div className="studio-dashboard-controls">
        <p className="account-muted">Active and inactive services with current ZAR pricing.</p>
        <button className="outline-button" type="button" onClick={() => void load()} disabled={loading}>
          {loading ? "Loading…" : "Refresh catalogue"}
        </button>
      </div>
      {error && <p className="account-error" role="alert">{error}</p>}
      {status && <p className="account-message" role="status">{status}</p>}

      {editing && (
        <form className="account-panel account-form" onSubmit={saveEdit}>
          <h2>Edit service: {editing.name}</h2>
          <label className="field-label">Service name
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          <label className="field-label">Description
            <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label className="field-label">Price label (e.g. R450 or R300 - R500)
            <input type="text" value={priceLabel} onChange={(e) => setPriceLabel(e.target.value)} />
          </label>
          <label className="field-label">Minimum amount (ZAR)
            <input type="number" step="0.01" min="0" value={minAmount} onChange={(e) => setMinAmount(e.target.value)} />
          </label>
          <label className="field-label">Maximum amount (ZAR)
            <input type="number" step="0.01" min="0" value={maxAmount} onChange={(e) => setMaxAmount(e.target.value)} />
          </label>
          <label className="consent-label">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} /> Active on booking menu
          </label>
          <div className="inline-links">
            <button className="button" type="submit" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
            <button className="outline-button" type="button" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="studio-dashboard-grid">
        {services.map((item) => (
          <article className="studio-dashboard-card" key={item.service_id}>
            <p className="studio-dashboard-card-label">{item.category_name}</p>
            <h3>{item.name}</h3>
            <p className="studio-dashboard-card-description">{item.price_label || "Price not set"} · {item.is_active ? "Active" : "Inactive"}</p>
            {item.requires_deposit && <p className="account-footnote">Deposit required: {item.deposit_percentage ?? 30}%</p>}
            <button className="outline-button" type="button" onClick={() => startEdit(item)}>Edit service & price</button>
          </article>
        ))}
      </div>
    </div>
  );
}
