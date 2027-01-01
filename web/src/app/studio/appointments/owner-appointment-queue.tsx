"use client";

import Image from "next/image";
import { clearOwnerSession } from "@/lib/browser-session";
import {
  brokerFetch,
  getBrokerSession,
  getOwnerMfaStatus,
  signInWithBroker,
  signOutWithBroker,
  type CbbsSession,
} from "@/lib/cbbs-api";
import { FormEvent, useCallback, useEffect, useState } from "react";

type Session = CbbsSession;
type Customer = { full_name: string; email: string | null; phone: string | null };
type AppointmentItem = {
  service_name_snapshot: string;
  price_label_snapshot: string;
  minimum_amount_snapshot: number;
  maximum_amount_snapshot: number;
  quantity: number;
};
type AppointmentRequest = {
  id: string;
  status: string;
  requested_start_at: string;
  requested_end_at: string | null;
  location_type: string;
  address: string | null;
  customer_message: string | null;
  created_at: string;
  customers: Customer | null;
  appointment_items: AppointmentItem[];
};

const configured = true;

async function currentSession(): Promise<Session | null> {
  return getBrokerSession();
}
async function assertOwner(_session: Session) {
  const status = await getOwnerMfaStatus();
  if (!status.is_owner || !status.access_granted) {
    throw new Error("This account does not currently have verified studio owner access.");
  }
}
async function loadAppointments(_session: Session): Promise<AppointmentRequest[]> {
  const response = await brokerFetch("/api/owner/appointments/pending", { method: "GET" });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error("Could not load appointment requests.");
  return Array.isArray(data) ? (data as AppointmentRequest[]) : [];
}
function johannesburgDateTime(value: string | null) {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-ZA", {
    timeZone: "Africa/Johannesburg",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find((item) => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}
function toJohannesburgIso(value: string) {
  // South Africa uses UTC+02:00 year-round.
  return new Date(`${value}:00+02:00`).toISOString();
}
function formatDate(value: string | null) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Johannesburg",
  }).format(new Date(value));
}
function moneyRange(item: AppointmentItem) {
  const min = Number(item.minimum_amount_snapshot);
  const max = Number(item.maximum_amount_snapshot);
  const price = min === max ? `R${min.toFixed(2)}` : `R${min.toFixed(2)}–R${max.toFixed(2)}`;
  return item.quantity > 1 ? `${item.quantity} × ${price}` : price;
}
function friendlyStatus(status: string) {
  if (status === "pending_owner_review" || status === "pending") return "Waiting for your review";
  return status.replaceAll("_", " ");
}
function friendlyLocation(locationType: string) {
  if (locationType === "house_call") return "House call";
  if (locationType === "studio") return "At the studio";
  return locationType.replaceAll("_", " ");
}

export function OwnerAppointmentQueue() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [requests, setRequests] = useState<AppointmentRequest[]>([]);
  const [starts, setStarts] = useState<Record<string, string>>({});
  const [ends, setEnds] = useState<Record<string, string>>({});
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [referenceImageUrls, setReferenceImageUrls] = useState<Record<string, string>>({});
  const [referenceImageMessages, setReferenceImageMessages] = useState<Record<string, string>>({});
  const [referenceImageLoadingId, setReferenceImageLoadingId] = useState<string | null>(null);

  const refresh = useCallback(async (active: Session) => {
    await assertOwner(active);
    const rows = await loadAppointments(active);
    setRequests(rows);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!configured) {
        setReady(true);
        return;
      }
      const saved = await currentSession();
      if (!active) return;
      if (saved) {
        try {
          await refresh(saved);
          if (active) setSession(saved);
        } catch (e) {
          clearOwnerSession();
          if (active) {
            setError(e instanceof Error ? e.message : "Studio access could not be verified.");
          }
        }
      }
      if (active) setReady(true);
    })();
    return () => {
      active = false;
    };
  }, [refresh]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const next = await signInWithBroker(email.trim(), password);
      await assertOwner(next);
      clearOwnerSession();
      setSession(next);
      setPassword("");
      await refresh(next);
      setMessage("Signed in.");
    } catch (e) {
      clearOwnerSession();
      setSession(null);
      setError(e instanceof Error ? e.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function setSchedule(item: AppointmentRequest) {
    if (!session) return;
    const startValue = starts[item.id] ?? johannesburgDateTime(item.requested_start_at);
    const endValue = ends[item.id] ?? johannesburgDateTime(item.requested_end_at);
    if (!startValue || !endValue) {
      setError("Choose both a start time and an end time before saving.");
      return;
    }
    let requestedStart: string;
    let requestedEnd: string;
    try {
      requestedStart = toJohannesburgIso(startValue);
      requestedEnd = toJohannesburgIso(endValue);
      if (new Date(requestedEnd).getTime() <= new Date(requestedStart).getTime()) {
        throw new Error("The end time must be after the start time.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Enter a valid date and time.");
      return;
    }

    setWorkingId(item.id);
    setError("");
    setMessage("");
    try {
      const response = await brokerFetch(`/api/owner/rpc/cbbs_owner_set_appointment_schedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_appointment_id: item.id,
          p_requested_start_at: requestedStart,
          p_requested_end_at: requestedEnd,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.message || data.details || "Could not save the appointment times.");
      }
      await refresh(session);
      setMessage("Times saved. Check your availability, then confirm or decline below.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the appointment times.");
    } finally {
      setWorkingId(null);
    }
  }

  async function act(item: AppointmentRequest, action: "confirm" | "decline") {
    if (!session) return;
    setWorkingId(item.id);
    setError("");
    setMessage("");
    try {
      const rpc =
        action === "confirm" ? "cbbs_owner_confirm_appointment" : "cbbs_owner_decline_appointment";
      const args =
        action === "confirm"
          ? { p_appointment_id: item.id }
          : { p_appointment_id: item.id, p_owner_response: responses[item.id]?.trim() || null };
      const response = await brokerFetch(`/api/owner/rpc/${rpc}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(args),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.message || data.details || `Could not ${action} this appointment request.`);
      }
      await refresh(session);
      setMessage(
        action === "confirm"
          ? "Appointment confirmed and added to your calendar."
          : "Appointment request declined.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Appointment action failed.");
    } finally {
      setWorkingId(null);
    }
  }

  async function loadReferenceImage(item: AppointmentRequest) {
    setReferenceImageLoadingId(item.id);
    setReferenceImageMessages((old) => ({ ...old, [item.id]: "" }));
    try {
      const response = await brokerFetch(
        `/api/owner/appointments/${encodeURIComponent(item.id)}/reference-image`,
        { method: "GET" },
      );
      const data = await response.json().catch(() => ({}));
      if (response.status === 404) {
        throw new Error("No reference image was attached to this request.");
      }
      if (!response.ok || typeof data.signedUrl !== "string") {
        throw new Error("Could not load the reference image. Please try again.");
      }
      setReferenceImageUrls((old) => ({ ...old, [item.id]: data.signedUrl }));
      setReferenceImageMessages((old) => ({
        ...old,
        [item.id]: "Private photo loaded (link expires after 60 seconds).",
      }));
    } catch (e) {
      setReferenceImageMessages((old) => ({
        ...old,
        [item.id]: e instanceof Error ? e.message : "Could not load the reference image.",
      }));
    } finally {
      setReferenceImageLoadingId(null);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      await signOutWithBroker();
    } finally {
      clearOwnerSession();
      setSession(null);
      setRequests([]);
      setBusy(false);
      setMessage("You have signed out.");
    }
  }

  if (!ready) {
    return (
      <div className="account-panel" aria-live="polite">
        Loading appointment requests…
      </div>
    );
  }

  return (
    <div className="account-shell studio-wide-shell">
      {!configured && (
        <div className="account-notice" role="status">
          <strong>Studio access is not configured.</strong>
          <p>
            The website build needs the Supabase project URL and public key. Never add a service-role key to this website.
          </p>
        </div>
      )}

      {message && (
        <p className="account-message" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}

      {session ? (
        <div className="studio-queue-wrap">
          <div className="studio-queue-toolbar">
            <p className="studio-queue-count">
              {requests.length === 0
                ? "No requests waiting for review"
                : `${requests.length} request${requests.length === 1 ? "" : "s"} waiting for your review`}
            </p>
            <div className="studio-queue-toolbar-actions">
              <button
                className="outline-button"
                type="button"
                onClick={() => void refresh(session)}
                disabled={busy}
              >
                Refresh list
              </button>
              <button className="outline-button" type="button" onClick={signOut} disabled={busy}>
                Sign out
              </button>
            </div>
          </div>

          {requests.length ? (
            <div className="studio-request-list">
              {requests.map((item) => {
                const startValue = starts[item.id] ?? johannesburgDateTime(item.requested_start_at);
                const endValue = ends[item.id] ?? johannesburgDateTime(item.requested_end_at);
                const savedStart = johannesburgDateTime(item.requested_start_at);
                const savedEnd = johannesburgDateTime(item.requested_end_at);
                const timesMatchSaved = startValue === savedStart && endValue === savedEnd;
                const canConfirm = Boolean(
                  item.requested_end_at && item.appointment_items?.length && timesMatchSaved,
                );

                return (
                  <article className="studio-request-card" key={item.id}>
                    <div className="studio-request-details">
                      <div className="studio-request-top">
                        <span className="studio-status-badge studio-status-warn">
                          {friendlyStatus(item.status)}
                        </span>
                        <span className="studio-request-received">
                          Received {formatDate(item.created_at)}
                        </span>
                      </div>

                      <h2 className="studio-request-customer">
                        {item.customers?.full_name || "Customer name not available"}
                      </h2>
                      <p className="studio-request-contact">
                        {item.customers?.phone || "No phone number"}
                        {item.customers?.email ? ` · ${item.customers.email}` : ""}
                      </p>

                      <dl className="studio-request-facts">
                        <div>
                          <dt>Requested time</dt>
                          <dd>
                            {formatDate(item.requested_start_at)} –{" "}
                            {formatDate(item.requested_end_at)}
                          </dd>
                        </div>
                        <div>
                          <dt>Location</dt>
                          <dd>
                            {friendlyLocation(item.location_type)}
                            {item.address ? ` (${item.address})` : ""}
                          </dd>
                        </div>
                      </dl>

                      <div className="studio-request-services">
                        <h3>Requested services</h3>
                        {item.appointment_items?.length ? (
                          <ul>
                            {item.appointment_items.map((service, index) => (
                              <li key={`${service.service_name_snapshot}-${index}`}>
                                <span>{service.service_name_snapshot}</span>
                                <strong>{moneyRange(service)}</strong>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="account-muted">
                            No services attached. Verify requested services before confirming.
                          </p>
                        )}
                      </div>

                      {item.customer_message && (
                        <div className="studio-request-note">
                          <h3>Customer message</h3>
                          <p>{item.customer_message}</p>
                        </div>
                      )}

                      <div className="reference-image-panel">
                        <button
                          className="outline-button"
                          type="button"
                          disabled={referenceImageLoadingId === item.id}
                          onClick={() => loadReferenceImage(item)}
                        >
                          {referenceImageLoadingId === item.id
                            ? "Loading photo…"
                            : referenceImageUrls[item.id]
                              ? "Refresh reference photo"
                              : "View reference photo"}
                        </button>
                        {referenceImageMessages[item.id] && (
                          <p className="account-muted" role="status">
                            {referenceImageMessages[item.id]}
                          </p>
                        )}
                        {referenceImageUrls[item.id] && (
                          <Image
                            src={referenceImageUrls[item.id]}
                            alt="Customer appointment reference photo"
                            width={960}
                            height={720}
                            unoptimized
                            className="studio-reference-img"
                          />
                        )}
                      </div>
                    </div>

                    <div className="studio-request-decision">
                      <div className="studio-decision-step">
                        <h3>Step 1: Confirm agreed times</h3>
                        <p className="account-muted">
                          Set the start and end time in South African local time (at least 24 hours ahead) based on the services requested.
                        </p>
                        <div className="studio-time-inputs">
                          <label className="field-label">
                            Start date and time
                            <input
                              type="datetime-local"
                              value={startValue}
                              onChange={(e) =>
                                setStarts((old) => ({ ...old, [item.id]: e.target.value }))
                              }
                            />
                          </label>
                          <label className="field-label">
                            End date and time
                            <input
                              type="datetime-local"
                              value={endValue}
                              onChange={(e) =>
                                setEnds((old) => ({ ...old, [item.id]: e.target.value }))
                              }
                            />
                          </label>
                        </div>
                        <button
                          className="outline-button"
                          type="button"
                          disabled={workingId === item.id || !startValue || !endValue}
                          onClick={() => setSchedule(item)}
                        >
                          {workingId === item.id ? "Saving…" : "Save agreed times"}
                        </button>
                      </div>

                      <div className="studio-decision-step">
                        <h3>Step 2: Confirm or decline</h3>
                        <label className="field-label">
                          Note to customer (optional, used if declining)
                          <textarea
                            rows={2}
                            maxLength={2000}
                            placeholder="For example: suggested alternative day or reason for declining"
                            value={responses[item.id] || ""}
                            onChange={(e) =>
                              setResponses((old) => ({ ...old, [item.id]: e.target.value }))
                            }
                          />
                        </label>
                        <div className="studio-decision-buttons">
                          <button
                            className="button"
                            type="button"
                            disabled={workingId === item.id || !canConfirm}
                            onClick={() => act(item, "confirm")}
                          >
                            Confirm appointment
                          </button>
                          <button
                            className="outline-button studio-btn-danger"
                            type="button"
                            disabled={workingId === item.id}
                            onClick={() => act(item, "decline")}
                          >
                            Decline request
                          </button>
                        </div>
                        {!canConfirm && (
                          <p className="studio-decision-hint">
                            Save both start and end times first. Confirming automatically rechecks your calendar for conflicts.
                          </p>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="empty-state">
              <h2>All caught up</h2>
              <p>
                There are no pending appointment requests right now. New requests from the website will appear here for your review.
              </p>
            </div>
          )}
        </div>
      ) : (
        <section className="account-panel">
          <h2>Owner sign in</h2>
          <p className="account-muted">
            Sign in with your Catchy Brows owner email and password to review appointment requests.
          </p>
          <form className="account-form" onSubmit={signIn}>
            <label className="field-label">
              Owner email
              <input
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label className="field-label">
              Password
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button className="button" type="submit" disabled={busy || !configured}>
              {busy ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
