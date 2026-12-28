"use client";

import { useCallback, useEffect, useState } from "react";

type OwnerSession = { access_token: string };
type Channel = "email" | "whatsapp";
type GateState = "review_required" | "reviewing" | "ready";

type ReviewRow = {
  notification_id: string;
  event_type: string;
  channel: Channel;
  purpose: string;
  queue_status: string;
  attempts: number;
  created_at: string;
  available_at: string;
  last_error_code: string | null;
  provider_delivery_status: string | null;
  provider_delivery_status_at: string | null;
  review_decision: "retain" | "expire" | null;
  reviewed_at: string | null;
  review_reason: string | null;
  can_expire: boolean;
};

type ReviewSnapshot = {
  pending_count: number;
  failed_count: number;
  processing_count: number;
  reviewed_count: number;
  unreviewed_count: number;
  total_count: number;
};

type ReviewCursor = { created_at: string; notification_id: string };

type ChannelReview = {
  channel: Channel;
  state: GateState;
  review_started_at: string | null;
  approved_at: string | null;
  approval_reason: string | null;
  reviewed_item_count: number;
  snapshot: ReviewSnapshot;
  rows: ReviewRow[];
  has_more: boolean;
  next_cursor: ReviewCursor | null;
};

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const channels: Channel[] = ["email", "whatsapp"];
const emptySnapshot: ReviewSnapshot = {
  pending_count: 0,
  failed_count: 0,
  processing_count: 0,
  reviewed_count: 0,
  unreviewed_count: 0,
  total_count: 0,
};

function safeErrorMessage(value: unknown, fallback: string): string {
  if (typeof value !== "object" || value === null) return fallback;
  const record = value as Record<string, unknown>;
  const message = record.message ?? record.details ?? record.hint;
  return typeof message === "string" ? message : fallback;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Johannesburg",
  }).format(new Date(value));
}

async function callOwnerRpc<T>(
  accessToken: string,
  functionName: string,
  args: Record<string, unknown>,
): Promise<T> {
  if (!supabaseUrl || !anonKey) throw new Error("Studio database access is not configured.");
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${functionName}`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(safeErrorMessage(data, "The channel review request failed."));
  return data as T;
}

export function NotificationChannelReleasePanel({ session }: { session: OwnerSession }) {
  const [reviews, setReviews] = useState<Partial<Record<Channel, ChannelReview>>>({});
  const [selectedIds, setSelectedIds] = useState<Partial<Record<Channel, string[]>>>({});
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [savingChannel, setSavingChannel] = useState<Channel | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadReview = useCallback(async (
    channel: Channel,
    cursor: ReviewCursor | null = null,
    append = false,
  ) => {
    const result = await callOwnerRpc<ChannelReview>(
      session.access_token,
      "cbbs_owner_notification_channel_review",
      {
        p_channel: channel,
        p_limit: 50,
        p_after_created_at: cursor?.created_at ?? null,
        p_after_notification_id: cursor?.notification_id ?? null,
      },
    );
    setReviews(current => {
      const previous = current[channel];
      return {
        ...current,
        [channel]: append && previous
          ? { ...result, rows: [...previous.rows, ...result.rows] }
          : result,
      };
    });
  }, [session.access_token]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      await Promise.all(channels.map(channel => loadReview(channel)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load channel release status.");
    } finally {
      setLoading(false);
    }
  }, [loadReview]);

  useEffect(() => {
    let active = true;
    (async () => {
      await Promise.resolve();
      if (active) await refreshAll();
    })();
    return () => { active = false; };
  }, [refreshAll]);

  async function startReview(channel: Channel) {
    const current = reviews[channel];
    if (current?.state === "ready" && !window.confirm(
      `Starting a new ${channel} review will pause new ${channel} notification claims until the review is approved again. Continue?`,
    )) return;

    setSavingChannel(channel);
    setError("");
    setMessage("");
    setSelectedIds(currentState => ({ ...currentState, [channel]: [] }));
    try {
      await callOwnerRpc<unknown>(
        session.access_token,
        "cbbs_owner_start_notification_channel_review",
        { p_channel: channel },
      );
      await loadReview(channel);
      setMessage(`${channel === "email" ? "Email" : "WhatsApp"} backlog review started. New claims for this channel are paused.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start the channel review.");
    } finally {
      setSavingChannel(null);
    }
  }

  async function decideSelected(channel: Channel, decision: "retain" | "expire") {
    const selected = selectedIds[channel] ?? [];
    const cleanReason = reason.trim();
    const review = reviews[channel];
    const selectedRows = review?.rows.filter(row => selected.includes(row.notification_id)) ?? [];
    if (!selected.length || selected.length > 50 || cleanReason.length < 10 || cleanReason.length > 250) {
      setError("Select up to 50 queue items and provide a reason of 10–250 characters.");
      return;
    }
    if (selectedRows.length !== selected.length) {
      setError("Refresh the review list before recording decisions.");
      return;
    }
    if (decision === "expire" && selectedRows.some(row => !row.can_expire)) {
      setError("Only pending/failed items at least 24 hours old without an authorised provider handoff can be expired.");
      return;
    }
    if (decision === "expire" && !window.confirm(
      `Expire ${selected.length} ${channel} notification(s)? They will be cancelled, not deleted. This cannot be undone.`,
    )) return;

    setSavingChannel(channel);
    setError("");
    setMessage("");
    try {
      const result = await callOwnerRpc<{
        decided_count?: number;
        skipped_count?: number;
      }>(
        session.access_token,
        "cbbs_owner_decide_notification_channel_backlog",
        {
          p_channel: channel,
          p_notification_ids: selected,
          p_decision: decision,
          p_reason: cleanReason,
        },
      );
      setSelectedIds(current => ({ ...current, [channel]: [] }));
      await loadReview(channel);
      const decided = Number(result.decided_count) || 0;
      const skipped = Number(result.skipped_count) || 0;
      setMessage(
        skipped
          ? `${decided} item(s) marked ${decision === "retain" ? "to retain" : "for expiry"}; ${skipped} skipped because their state or eligibility changed.`
          : `${decided} item(s) marked ${decision === "retain" ? "to retain" : "for expiry"}.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record the selected backlog decisions.");
    } finally {
      setSavingChannel(null);
    }
  }

  async function approveChannel(channel: Channel) {
    const review = reviews[channel];
    const cleanReason = reason.trim();
    if (!review || review.snapshot.unreviewed_count !== 0 || review.snapshot.processing_count !== 0) {
      setError("Every pre-existing queued item must have a decision and all earlier processing leases must finish before approval.");
      return;
    }
    if (cleanReason.length < 10 || cleanReason.length > 250) {
      setError("Provide an approval reason of 10–250 characters.");
      return;
    }
    if (!window.confirm(
      `Approve ${channel} for dispatcher claims? Retained pre-existing notifications may be delivered once the provider and worker are separately configured.`,
    )) return;

    setSavingChannel(channel);
    setError("");
    setMessage("");
    try {
      await callOwnerRpc<unknown>(
        session.access_token,
        "cbbs_owner_approve_notification_channel",
        { p_channel: channel, p_reason: cleanReason },
      );
      setSelectedIds(current => ({ ...current, [channel]: [] }));
      await loadReview(channel);
      setMessage(`${channel === "email" ? "Email" : "WhatsApp"} is approved at the database claim gate. Provider configuration is still a separate requirement.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not approve this notification channel.");
    } finally {
      setSavingChannel(null);
    }
  }

  function toggleSelected(channel: Channel, id: string, checked: boolean) {
    setSelectedIds(current => {
      const existing = current[channel] ?? [];
      if (!checked) return { ...current, [channel]: existing.filter(value => value !== id) };
      if (existing.includes(id) || existing.length >= 50) return current;
      return { ...current, [channel]: [...existing, id] };
    });
  }

  return <section className="notification-backlog notification-channel-release" aria-labelledby="notification-channel-release-title">
    <div className="account-panel-heading">
      <div>
        <p className="eyebrow">Delivery release controls</p>
        <h3 id="notification-channel-release-title">Email and WhatsApp release gates</h3>
        <p className="account-muted">
          A channel stays blocked until its existing queue has been reviewed and every older item has an audited retain or expire decision.
        </p>
      </div>
      <button className="outline-button" type="button" onClick={() => void refreshAll()} disabled={loading || savingChannel !== null}>
        {loading ? "Refreshing…" : "Refresh gates"}
      </button>
    </div>

    {channels.map(channel => {
      const review = reviews[channel];
      const snapshot = review?.snapshot ?? emptySnapshot;
      const selected = selectedIds[channel] ?? [];
      const selectedRows = review?.rows.filter(row => selected.includes(row.notification_id)) ?? [];
      const canExpireSelected = selectedRows.length > 0
        && selectedRows.length === selected.length
        && selectedRows.every(row => row.can_expire);
      const isSaving = savingChannel === channel;
      const stateLabel = review?.state === "ready"
        ? "Approved for claims"
        : review?.state === "reviewing"
        ? "Review in progress · claims paused"
        : "Blocked · owner review required";

      return <div className="notification-channel-review" key={channel}>
        <div className="account-panel-heading">
          <div>
            <span className="account-status">{stateLabel}</span>
            <h4>{channel === "email" ? "Email" : "WhatsApp"}</h4>
            <p className="account-muted">
              {review?.state === "ready"
                ? `Approved ${review.approved_at ? formatDate(review.approved_at) : "by the owner"} · ${review.reviewed_item_count} existing item(s) reviewed.`
                : review?.state === "reviewing"
                ? `Review started ${review.review_started_at ? formatDate(review.review_started_at) : ""}. New claims remain paused.`
                : "This channel cannot be claimed by the dispatcher yet."}
            </p>
          </div>
          {review?.state !== "reviewing" && (
            <button
              className="outline-button"
              type="button"
              onClick={() => void startReview(channel)}
              disabled={loading || savingChannel !== null}
            >
              {review?.state === "ready" ? "Re-open review" : "Start backlog review"}
            </button>
          )}
        </div>

        <div className="inline-links">
          <span className="account-status">Pending: {snapshot.pending_count}</span>
          <span className="account-status">Failed: {snapshot.failed_count}</span>
          <span className="account-muted">Processing: {snapshot.processing_count}</span>
          {review?.state === "reviewing" && <>
            <span className="account-muted">Reviewed: {snapshot.reviewed_count}</span>
            <span className="account-muted">Needs decision: {snapshot.unreviewed_count}</span>
          </>}
        </div>

        {review?.state === "reviewing" && <>
          {review.rows.length ? <div className="account-appointments">
            {review.rows.map(row => <article className="account-appointment" key={row.notification_id}>
              <div>
                <span className="account-status">
                  {row.queue_status} · {row.review_decision === "retain"
                    ? "Retain decision recorded"
                    : row.review_decision === "expire"
                    ? "Expired"
                    : "Decision required"}
                </span>
                <h5>{row.event_type}</h5>
                <p>
                  {row.purpose.replaceAll("_", " ")}
                  {" · "}
                  {formatDate(row.created_at)}
                  {" · "}
                  {row.attempts} attempt(s)
                </p>
                {row.last_error_code && <p>Last error: {row.last_error_code}</p>}
                {row.provider_delivery_status && (
                  <p>Provider status: {row.provider_delivery_status}
                    {row.provider_delivery_status_at ? ` · ${formatDate(row.provider_delivery_status_at)}` : ""}
                  </p>
                )}
                {row.review_reason && <p>Review reason: {row.review_reason}</p>}
              </div>
              {row.queue_status === "pending" || row.queue_status === "failed" ? (
                <label className="field-label">
                  <input
                    type="checkbox"
                    checked={selected.includes(row.notification_id)}
                    disabled={isSaving || (!selected.includes(row.notification_id) && selected.length >= 50)}
                    onChange={event => toggleSelected(channel, row.notification_id, event.target.checked)}
                  />
                  Select item
                </label>
              ) : <span className="account-muted">No further action available</span>}
            </article>)}
          </div> : <div className="empty-state">
            <h5>{loading ? "Loading channel backlog…" : "No pre-existing queued items"}</h5>
            <p>There are no pending or failed items from before this review began.</p>
          </div>}

          {review.has_more && review.next_cursor && (
            <button
              className="outline-button"
              type="button"
              onClick={() => void loadReview(channel, review.next_cursor, true)}
              disabled={isSaving || loading}
            >
              Load next 50 items
            </button>
          )}

          <div className="account-form">
            <label className="field-label">
              Audit reason
              <input
                type="text"
                maxLength={250}
                value={reason}
                onChange={event => setReason(event.target.value)}
                placeholder="Explain why these items should be retained, expired or approved"
                disabled={isSaving}
              />
            </label>
            <div className="inline-links">
              <span className="account-muted">{selected.length} selected · reason required (10–250 characters)</span>
              <button
                className="outline-button"
                type="button"
                onClick={() => void decideSelected(channel, "retain")}
                disabled={isSaving || selected.length < 1 || selected.length > 50 || reason.trim().length < 10 || reason.trim().length > 250}
              >
                Retain selected
              </button>
              <button
                className="outline-button"
                type="button"
                onClick={() => void decideSelected(channel, "expire")}
                disabled={isSaving || !canExpireSelected || reason.trim().length < 10 || reason.trim().length > 250}
              >
                Expire selected
              </button>
            </div>
          </div>

          <div className="account-form">
            <p className="account-muted">
              Approval is blocked until all pre-review queued items have a decision and all pre-existing processing attempts finish.
            </p>
            <button
              className="button"
              type="button"
              onClick={() => void approveChannel(channel)}
              disabled={isSaving || snapshot.unreviewed_count !== 0 || snapshot.processing_count !== 0 || reason.trim().length < 10 || reason.trim().length > 250}
            >
              {isSaving ? "Saving…" : `Approve ${channel} claim gate`}
            </button>
          </div>
        </>}

        {review?.state === "ready" && (
          <p className="account-footnote">
            The database gate now permits this channel to be claimed. This does not configure a provider, set worker secrets, enable an external schedule or send a message.
          </p>
        )}
      </div>;
    })}

    {message && <p className="account-message" role="status">{message}</p>}
    {error && <p className="account-error" role="alert">{error}</p>}
  </section>;
}
