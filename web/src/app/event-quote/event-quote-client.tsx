"use client";

import { useEffect, useState } from "react";
import { TurnstileChallenge } from "../experience-ui";

type QuoteItem = {
  description: string;
  quantity: number;
  unit_amount: number;
  line_total: number;
};

type PublicQuote = {
  status: "sent" | "accepted" | "declined" | "expired" | "unavailable";
  quote_reference?: string;
  customer_name?: string;
  event_type?: string;
  event_date?: string;
  venue_name?: string | null;
  venue_address?: string | null;
  group_size?: number;
  preferred_completion_time?: string | null;
  total_amount?: number;
  deposit_percentage?: number;
  deposit_amount?: number;
  final_payment_deadline_at?: string;
  valid_until?: string;
  terms?: string | null;
  customer_response_note?: string | null;
  items?: QuoteItem[];
};

type Action = "view" | "respond";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
const configured = Boolean(supabaseUrl && anonKey && turnstileSiteKey);

function money(value: number) {
  return new Intl.NumberFormat("en-ZA", {
    style: "currency",
    currency: "ZAR",
    minimumFractionDigits: 2,
  }).format(value);
}

function dateTime(value: string | undefined) {
  if (!value) return "Not specified";
  return new Intl.DateTimeFormat("en-ZA", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Africa/Johannesburg",
  }).format(new Date(value));
}

function eventDate(value: string | undefined) {
  if (!value) return "Not specified";
  return new Intl.DateTimeFormat("en-ZA", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Africa/Johannesburg",
  }).format(new Date(value + "T12:00:00+02:00"));
}

export function EventQuoteClient() {
  const [token, setToken] = useState("");
  const [quote, setQuote] = useState<PublicQuote | null>(null);
  const [challengeAction, setChallengeAction] = useState<Action | null>(null);
  const [challengeToken, setChallengeToken] = useState("");
  const [challengeReset, setChallengeReset] = useState(0);
  const [decision, setDecision] = useState<"accepted" | "declined" | null>(null);
  const [customerNote, setCustomerNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      const value = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
      if (!/^[0-9a-f]{64}$/i.test(value)) {
        setError("This quote link is incomplete or invalid. Contact Catchy Brows Beauty Studio for a new link.");
        return;
      }
      setToken(value.toLowerCase());
      setChallengeAction("view");
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!challengeAction || !challengeToken || busy || !token) return;
    const action = challengeAction;
    const tokenValue = challengeToken;
    const timer = window.setTimeout(() => {
      setChallengeToken("");
      setBusy(true);
      setError("");
      setNotice("");

      void (async () => {
        try {
          const response = await fetch(supabaseUrl + "/functions/v1/cbbs-public-event-quote?forceFunctionRegion=eu-west-1", {
            method: "POST",
            headers: { apikey: anonKey, "Content-Type": "application/json" },
            body: JSON.stringify({
              action,
              token,
              decision: action === "respond" ? decision : undefined,
              customerNote: action === "respond" ? (customerNote.trim() || null) : null,
              turnstileToken: tokenValue,
            }),
          });
          const data = await response.json().catch(() => null);
          if (!response.ok) {
            throw new Error(data?.message || "The quote could not be retrieved. Contact the studio for assistance.");
          }

          if (action === "view") {
            const next = data?.quote as PublicQuote | undefined;
            if (!next || typeof next.status !== "string") {
              throw new Error("This quote link is unavailable or has expired.");
            }
            setQuote(next);
            if (next.status === "expired" || next.status === "unavailable") {
              setError(next.status === "expired"
                ? "This quote has expired. Contact the studio to request an updated quote."
                : "This quote link is no longer available. Contact the studio for assistance.");
            }
          } else {
            const result = data?.result;
            if (!result || (result.status !== "accepted" && result.status !== "declined" && result.status !== "expired")) {
              throw new Error("The studio could not confirm that your response was recorded.");
            }
            setQuote(current => current ? { ...current, status: result.status } : current);
            setNotice(result.status === "accepted"
              ? "Your acceptance has been recorded. The studio must still confirm availability and create the event booking. No date is reserved yet."
              : result.status === "declined"
                ? "Your decision has been recorded. The studio can review your response and discuss alternatives."
                : "This quote has expired. Contact the studio if you still need the services.");
            setDecision(null);
          }
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "The quote service is unavailable.");
        } finally {
          setBusy(false);
          setChallengeAction(null);
          setChallengeReset(value => value + 1);
        }
      })();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [challengeAction, challengeToken, busy, token, decision, customerNote]);

  function requestDecision(value: "accepted" | "declined") {
    if (!quote || quote.status !== "sent" || busy) return;
    setDecision(value);
    setError("");
    setNotice("");
    setChallengeToken("");
    setChallengeAction("respond");
    setChallengeReset(current => current + 1);
  }

  if (!configured) {
    return (
      <div className="account-notice" role="status">
        <strong>Quote access is temporarily unavailable.</strong>
        <p>Contact Catchy Brows Beauty Studio using the contact details on its website.</p>
      </div>
    );
  }

  return (
    <div className="account-shell event-quote-shell">
      <section className="account-panel">
        <p className="eyebrow">Catchy Brows Beauty Studio</p>
        <h2>Event quotation</h2>
        <p className="account-muted">
          This private link shows the quote prepared for your event. Review the services, amounts and terms before responding.
        </p>

        {error && <p className="account-error" role="alert">{error}</p>}
        {error && !quote && token && (
          <button className="outline-button" type="button" disabled={busy}
            onClick={() => { setError(""); setChallengeToken(""); setChallengeReset(value => value + 1); setChallengeAction("view"); }}>
            Try opening the quote again
          </button>
        )}
        {notice && <p className="account-message" role="status">{notice}</p>}

        {!quote && !error && (
          <div className="account-notice">
            <p>Complete the security check to open your quote.</p>
          </div>
        )}

        {quote && quote.status !== "unavailable" && quote.status !== "expired" && (
          <>
            <div className="event-quote-summary">
              <div>
                <span className="account-status">{quote.status === "sent" ? "Awaiting your response" : quote.status === "accepted" ? "Accepted" : "Declined"}</span>
                <h3>{quote.quote_reference}</h3>
                <p>Prepared for {quote.customer_name}</p>
              </div>
              <div>
                <strong>{eventDate(quote.event_date)}</strong>
                <p>{quote.event_type} · Group of {quote.group_size}</p>
                {quote.venue_name && <p>{quote.venue_name}</p>}
                {quote.venue_address && <p>{quote.venue_address}</p>}
                {quote.preferred_completion_time && <p>Preferred completion: {quote.preferred_completion_time.slice(0, 5)} SAST</p>}
              </div>
            </div>

            <div className="account-appointments">
              {(quote.items ?? []).map((item, index) => (
                <article className="account-appointment" key={index}>
                  <div>
                    <strong>{item.description}</strong>
                    <p>{item.quantity} × {money(item.unit_amount)}</p>
                  </div>
                  <strong>{money(item.line_total)}</strong>
                </article>
              ))}
            </div>

            <div className="event-quote-totals">
              <div><span>Quote total</span><strong>{money(quote.total_amount ?? 0)}</strong></div>
              <div><span>Deposit ({quote.deposit_percentage}%)</span><strong>{money(quote.deposit_amount ?? 0)}</strong></div>
              <div><span>Final payment deadline</span><strong>{dateTime(quote.final_payment_deadline_at)}</strong></div>
              <div><span>Quote expires</span><strong>{dateTime(quote.valid_until)}</strong></div>
            </div>
            <p className="account-footnote">
              The deposit amount shown is part of the agreed quotation; this page does not collect a deposit or any other payment. If you accept, the owner must still confirm the booking. Once confirmed, the full quoted total is due by the displayed seven-day payment deadline.
            </p>

            {quote.terms && (
              <div className="account-notice">
                <strong>Quote terms</strong>
                <p className="event-quote-terms">{quote.terms}</p>
              </div>
            )}

            {quote.customer_response_note && (
              <div className="account-notice">
                <strong>Your response note</strong>
                <p>{quote.customer_response_note}</p>
              </div>
            )}

            {quote.status === "sent" && (
              <div className="event-quote-response">
                <label className="field-label">Message to the studio (optional)
                  <textarea
                    rows={3}
                    maxLength={1000}
                    value={customerNote}
                    onChange={event => setCustomerNote(event.target.value)}
                    placeholder="Add a question or note about this quote."
                  />
                </label>
                <div className="inline-links">
                  <button className="button" type="button" disabled={busy} onClick={() => requestDecision("accepted")}>
                    Accept quote
                  </button>
                  <button className="outline-button" type="button" disabled={busy} onClick={() => requestDecision("declined")}>
                    Decline quote
                  </button>
                </div>
                <p className="account-footnote">
                  Accepting this quote does not confirm the event or reserve the date. The studio owner must still confirm availability and create the booking. No payment is collected on this page.
                </p>
              </div>
            )}
          </>
        )}

        {challengeAction && !busy && (
          <div className="event-quote-challenge">
            <p>{challengeAction === "view" ? "Security verification is required to open this quote." : decision === "accepted" ? "Complete the security check to accept this quote." : "Complete the security check to decline this quote."}</p>
            <TurnstileChallenge
              key={challengeReset}
              siteKey={turnstileSiteKey}
              action={challengeAction === "view" ? "cbbs_event_quote_view" : "cbbs_event_quote_response"}
              onToken={setChallengeToken}
            />
          </div>
        )}

        {busy && <p className="account-muted" role="status">Verifying and recording your response…</p>}
      </section>
    </div>
  );
}
