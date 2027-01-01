"use client";

import { ownerRpc } from "@/lib/cbbs-api";
import { useCallback, useEffect, useState } from "react";

type AuditRow = {
  id: number;
  action: string;
  entity_type: string;
  entity_id: string | null;
  occurred_at: string;
  details: Record<string, unknown>;
};

type SettingRow = {
  setting_key: string;
  setting_value: unknown;
  description: string | null;
  updated_at: string;
};

export function OwnerAuditSettings() {
  const [events, setEvents] = useState<AuditRow[]>([]);
  const [settings, setSettings] = useState<SettingRow[]>([]);
  const [entityFilter, setEntityFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (filter: string) => {
    setLoading(true);
    setError("");
    try {
      const [auditRes, settingsRes] = await Promise.all([
        ownerRpc<AuditRow[]>("cbbs_owner_list_audit_events", {
          p_limit: 100,
          p_entity_type: filter || null,
        }),
        ownerRpc<SettingRow[]>("cbbs_owner_get_business_settings"),
      ]);
      setEvents(Array.isArray(auditRes) ? auditRes : []);
      setSettings(Array.isArray(settingsRes) ? settingsRes : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load audit records and settings.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [auditRes, settingsRes] = await Promise.all([
          ownerRpc<AuditRow[]>("cbbs_owner_list_audit_events", {
            p_limit: 100,
            p_entity_type: entityFilter || null,
          }),
          ownerRpc<SettingRow[]>("cbbs_owner_get_business_settings"),
        ]);
        if (active) {
          setEvents(Array.isArray(auditRes) ? auditRes : []);
          setSettings(Array.isArray(settingsRes) ? settingsRes : []);
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load audit records and settings.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [entityFilter]);

  return (
    <div className="studio-dashboard">
      <div className="studio-dashboard-controls">
        <label className="field-label">Filter activity by area
          <select value={entityFilter} onChange={(e) => setEntityFilter(e.target.value)}>
            <option value="">All activity</option>
            <option value="appointment">Appointments</option>
            <option value="training_enquiry">Training enquiries</option>
            <option value="event_enquiry">Event enquiries</option>
            <option value="payment_transaction">Payments</option>
            <option value="loyalty_transaction">Loyalty</option>
            <option value="customer">Customers</option>
            <option value="service">Services</option>
          </select>
        </label>
        <button className="outline-button" type="button" onClick={() => void load(entityFilter)} disabled={loading}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      {error && <p className="account-error" role="alert">{error}</p>}

      <h2>Business settings</h2>
      <div className="studio-dashboard-grid">
        {settings.map((s) => (
          <article className="studio-dashboard-card" key={s.setting_key}>
            <p className="studio-dashboard-card-label">{s.setting_key}</p>
            <p className="studio-dashboard-card-description">{s.description}</p>
            <pre className="account-footnote">{JSON.stringify(s.setting_value, null, 2)}</pre>
          </article>
        ))}
      </div>

      <h2>Activity history (last 12 months)</h2>
      {!events.length ? (
        <p className="empty-state">No activity recorded for this filter yet.</p>
      ) : (
        <div className="studio-dashboard-grid">
          {events.map((ev) => (
            <article className="studio-dashboard-card" key={ev.id}>
              <p className="studio-dashboard-card-label">{ev.entity_type} · {ev.action}</p>
              <p className="account-footnote">{new Date(ev.occurred_at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg" })}</p>
              <pre className="account-footnote">{JSON.stringify(ev.details, null, 2)}</pre>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
