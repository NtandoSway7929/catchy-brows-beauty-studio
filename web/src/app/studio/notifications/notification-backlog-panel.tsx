"use client";

import { useCallback, useEffect, useState } from "react";

type OwnerSession = {
  access_token: string;
};

type BacklogRow = {
  notification_id: string;
  event_type: string;
  channel: "email" | "whatsapp";
  purpose: "transactional" | "direct_marketing";
  queue_status: "pending" | "failed";
  attempts: number;
  created_at: string;
  available_at: string;
  retry_waiting: boolean;
  age_hours: number;
  last_error_code: string | null;
  provider_delivery_status: string | null;
  provider_delivery_status_at: string | null;
  can_expire: boolean;
};

type BacklogSummary = {
  pending_email: number;
  failed_email: number;
  processing_email: number;
  pending_whatsapp: number;
  failed_whatsapp: number;
  processing_whatsapp: number;
};

type BacklogResponse = {
  summary: BacklogSummary;
  rows: BacklogRow[];
  row_limit: number;
  expiry_minimum_age_hours: number;
};

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const emptySummary: BacklogSummary = {
  pending_email: 0,
  failed_email: 0,
  processing_email: 0,
  pending_whatsapp: 0,
  failed_whatsapp: 0,
  processing_whatsapp: 0,
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Johannesburg",
  }).format(new Date(value));
}

function safeErrorMessage(value: unknown, fallback: string): string {
  if (typeof value !== "object" || value === null) return fallback;
  const record = value as Record<string, unknown>;
  const message = record.message ?? record.details ?? record.hint;
  return typeof message === "string" ? message : fallback;
}

export function NotificationBacklogPanel({ session }: { session: OwnerSession }) {
  const [summary, setSummary] = useState<BacklogSummary>(emptySummary);
  const [rows, setRows] = useState<BacklogRow[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    if (!supabaseUrl || !anonKey) {
      setError("Studio database access is not configured.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `${supabaseUrl}/rest/v1/rpc/cbbs_owner_notification_backlog`,
        {
          method: "POST",
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${session.access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_limit: 100 }),
        },
      );
      const data: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(safeErrorMessage(data, "Could not load notification backlog."));
      if (typeof data !== "object" || data === null || Array.isArray(data)) {
        throw new Error("The notification backlog response was invalid.");
      }

      const payload = data as Partial<BacklogResponse>;
      const nextRows = Array.isArray(payload.rows) ? payload.rows : [];
      const nextSummary = payload.summary && typeof payload.summary === "object"
        ? { ...emptySummary, ...payload.summary }
        : emptySummary;
      setRows(nextRows);
      setSummary(nextSummary);
      const eligible = new Set(nextRows.filter(row => row.can_expire).map(row => row.notification_id));
      setSelectedIds(current => current.filter(id => eligible.has(id)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load notification backlog.");
    } finally {
      setLoading(false);
    }
  }, [session.access_token]);

  useEffect(() => {
    let active = true;
    (async () => {
      await Promise.resolve();
      if (active) await refresh();
    })();
    return () => { active = false; };
  }, [refresh]);

  function toggleSelection(id: string, checked: boolean) {
    setSelectedIds(current => {
      if (!checked) return current.filter(value => value !== id);
      if (current.includes(id) || current.length >= 50) return current;
      return [...current, id];
    });
  }

  async function expireSelected() {
    const cleanReason = reason.trim();
    if (!selectedIds.length || selectedIds.length > 50 || cleanReason.length < 10 || cleanReason.length > 250) {
      setError("Select up to 50 eligible notifications and provide an expiry reason of 10–250 characters.");
      return;
    }

    const confirmed = window.confirm(
      `Expire ${selectedIds.length} selected stale notification(s)? They will be cancelled, not deleted. This cannot be undone.`,
    );
    if (!confirmed) return;

    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `${supabaseUrl}/rest/v1/rpc/cbbs_owner_expire_notification_backlog`,
        {
          method: "POST",
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${session.access_token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            p_notification_ids: selectedIds,
            p_reason: cleanReason,
          }),
        },
      );
      const data: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(safeErrorMessage(data, "Could not expire the selected notifications."));

      const result = typeof data === "object" && data !== null
        ? data as { expired_count?: number; skipped_count?: number }
        : {};
      const expired = Number(result.expired_count) || 0;
      const skipped = Number(result.skipped_count) || 0;
      setSelectedIds([]);
      setReason("");
      setMessage(
        skipped
          ? `Expired ${expired} notification(s). ${skipped} were skipped because they no longer met the expiry rules.`
          : `Expired ${expired} notification(s).`,
      );
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not expire the selected notifications.");
    } finally {
      setSaving(false);
    }
  }

  const eligibleSelected = selectedIds.length;
  const totalQueued = summary.pending_email + summary.failed_email
    + summary.pending_whatsapp + summary.failed_whatsapp;
  const totalProcessing = summary.processing_email + summary.processing_whatsapp;

  return <section className="notification-backlog" aria-labelledby="notification-backlog-title">
    <div className="account-panel-heading">
      <div>
        <p className="eyebrow">External delivery queue</p>
        <h3 id="notification-backlog-title">Notification backlog</h3>
        <p className="account-muted">
          Review queued customer notifications before enabling or re-enabling a delivery channel.
        </p>
      </div>
      <button className="outline-button" type="button" onClick={() => void refresh()} disabled={loading || saving}>
        {loading ? "Refreshing…" : "Refresh backlog"}
      </button>
    </div>

    <div className="inline-links" aria-live="polite">
      <span className="account-status">Email pending: {summary.pending_email}</span>
      <span className="account-status">Email failed: {summary.failed_email}</span>
      <span className="account-status">WhatsApp pending: {summary.pending_whatsapp}</span>
      <span className="account-status">WhatsApp failed: {summary.failed_whatsapp}</span>
      <span className="account-muted">Currently processing: {totalProcessing}</span>
      <span className="account-muted">Queued / retryable: {totalQueued}</span>
    </div>

    <p className="account-footnote">
      Only pending or failed email/WhatsApp notifications are listed. Active processing rows,
      internal owner alerts and provider-authorised handoffs cannot be expired here. Expiry is
      limited to rows at least 24 hours old.
    </p>

    {rows.length ? <div className="account-appointments">
      {rows.map(row => <article className="account-appointment" key={row.notification_id}>
        <div>
          <span className="account-status">
            {row.channel === "email" ? "Email" : "WhatsApp"} · {row.queue_status}
            {row.can_expire ? " · Eligible for expiry" : " · Not yet eligible"}
          </span>
          <h4>{row.event_type}</h4>
          <p>
            {row.purpose === "direct_marketing" ? "Direct marketing" : "Transactional"}
            {" · "}
            {formatDate(row.created_at)}
            {" · "}
            {row.age_hours} hour(s) old
            {" · "}
            {row.attempts} attempt(s)
          </p>
          {row.last_error_code && <p>Last delivery error: {row.last_error_code}</p>}
          {row.provider_delivery_status && (
            <p>Provider status: {row.provider_delivery_status}
              {row.provider_delivery_status_at ? ` · ${formatDate(row.provider_delivery_status_at)}` : ""}
            </p>
          )}
          {row.queue_status === "pending" && (
            <p>
              {row.retry_waiting ? "Retry becomes available: " : "Retry eligible since: "}
              {formatDate(row.available_at)}
            </p>
          )}
        </div>
        <label className="field-label">
          <input
            type="checkbox"
            checked={selectedIds.includes(row.notification_id)}
            disabled={!row.can_expire || saving || (!selectedIds.includes(row.notification_id) && selectedIds.length >= 50)}
            onChange={event => toggleSelection(row.notification_id, event.target.checked)}
          />
          Select for expiry
        </label>
      </article>)}
    </div> : <div className="empty-state">
      <h4>{loading ? "Loading notification backlog…" : "No queued external notifications"}</h4>
      {!loading && <p>There are no pending or failed email/WhatsApp notifications to review.</p>}
    </div>}

    {rows.length === 100 && (
      <p className="account-footnote">Showing the oldest 100 eligible-channel queue records. Expire or reconcile these to reveal the next oldest batch.</p>
    )}

    <div className="account-form">
      <label className="field-label">
        Reason for expiry
        <input
          type="text"
          maxLength={250}
          value={reason}
          onChange={event => setReason(event.target.value)}
          placeholder="Explain why these notifications are no longer required"
          disabled={saving}
        />
      </label>
      <div className="inline-links">
        <span className="account-muted">{eligibleSelected} selected · 10–250 character reason required</span>
        <button
          className="outline-button"
          type="button"
          onClick={() => void expireSelected()}
          disabled={saving || loading || eligibleSelected < 1 || eligibleSelected > 50 || reason.trim().length < 10 || reason.trim().length > 250}
        >
          {saving ? "Expiring…" : `Expire selected (${eligibleSelected})`}
        </button>
      </div>
    </div>

    {message && <p className="account-message" role="status">{message}</p>}
    {error && <p className="account-error" role="alert">{error}</p>}
  </section>;
}
