"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type Session = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user?: { id: string; email?: string };
};

type QuoteItem = { description: string; quantity: number; unit_amount: number; line_total: number };
type EventBooking = {
  booking_id: string; status: string; event_date: string; starts_at: string | null;
  ends_at: string | null; confirmed_at: string | null; payment_deadline_at: string | null;
  cancellation_reason: string | null;
};
type EventQuote = {
  quote_id: string; quote_reference: string; total_amount: number; deposit_percentage: number;
  deposit_amount: number; valid_until: string; terms: string | null;
  status: "draft" | "sent" | "accepted" | "declined" | "expired" | "superseded";
  sent_at: string | null; accepted_at: string | null; declined_at: string | null;
  customer_response_note: string | null; has_active_acceptance_link: boolean;
  items: QuoteItem[]; booking: EventBooking | null;
};
type QuoteDraftItem = { description: string; quantity: string; unitAmount: string };
type QuoteDraft = { items: QuoteDraftItem[]; depositPercentage: string; validUntil: string; terms: string };
type BookingTimeDraft = { startsAt: string; endsAt: string };

type EventEnquiry = {
  enquiry_id: string;
  customer_name: string;
  customer_email: string | null;
  customer_phone: string | null;
  customer_email_transactional_enabled: boolean;
  customer_whatsapp_transactional_enabled: boolean;
  event_type: string;
  event_date: string;
  venue_name: string | null;
  venue_address: string | null;
  group_size: number;
  preferred_completion_time: string | null;
  requested_services: string[];
  customer_message: string | null;
  status: "submitted" | "under_review" | "quoted" | "accepted" | "declined" | "withdrawn";
  owner_response: string | null;
  reviewed_at: string | null;
  declined_at: string | null;
  created_at: string;
  updated_at: string;
  quotes: EventQuote[];
};

type Workspace = { enquiries: EventEnquiry[] };
type Filter = "all" | "submitted" | "under_review" | "declined" | "quoted" | "accepted" | "withdrawn";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const storageKey = "cbbs.owner.session.v1";
const configured = Boolean(supabaseUrl && anonKey);
const timeZone = "Africa/Johannesburg";

function formatLocalInputSast(timestamp: number) {
  return new Date(timestamp + 2 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

function quoteExpiryDefault(eventDate: string) {
  const eventMidnight = Date.parse(eventDate + "T00:00:00+02:00");
  const deadline = eventMidnight - (6 * 24 * 60 * 60 * 1000) - 1000;
  const suggested = Math.min(Date.now() + 3 * 24 * 60 * 60 * 1000, deadline - 60 * 60 * 1000);
  return suggested > Date.now() ? formatLocalInputSast(suggested) : "";
}

function localSastInputToIso(value: string) {
  const parsed = new Date(value + ":00+02:00");
  if (!value || !Number.isFinite(parsed.getTime())) throw new Error("Enter a valid South African date and time.");
  return parsed.toISOString();
}

function newQuoteToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function hashQuoteToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function buildQuoteLink(token: string) {
  const configuredSiteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const base = configuredSiteUrl || (window.location.origin + "/catchy-brows-beauty-studio/");
  const url = new URL("event-quote/", base.endsWith("/") ? base : base + "/");
  url.hash = "token=" + encodeURIComponent(token);
  return url.toString();
}

function initialQuoteDraft(item: EventEnquiry): QuoteDraft {
  return {
    items: [{ description: item.requested_services.join(", ") || item.event_type, quantity: "1", unitAmount: "" }],
    depositPercentage: "",
    validUntil: quoteExpiryDefault(item.event_date),
    terms: "",
  };
}

function money(value: number) {
  return new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR", minimumFractionDigits: 2 }).format(value);
}

function saveSession(session: Session | null) {
  if (session) localStorage.setItem(storageKey, JSON.stringify(session));
  else localStorage.removeItem(storageKey);
}

function readSession(): Session | null {
  try {
    const value = localStorage.getItem(storageKey);
    return value ? JSON.parse(value) as Session : null;
  } catch {
    return null;
  }
}

async function authRequest(path: string, body?: unknown) {
  const response = await fetch(supabaseUrl + "/auth/v1/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: anonKey },
    body: JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.msg || data.message || data.error_description || data.error || "Authentication request failed.");
  }
  return data;
}

async function currentSession(): Promise<Session | null> {
  const saved = readSession();
  if (!saved) return null;
  if (saved.expires_at && saved.expires_at * 1000 > Date.now() + 60_000) return saved;
  if (!saved.refresh_token) {
    saveSession(null);
    return null;
  }
  try {
    const refreshed = await authRequest("token?grant_type=refresh_token", {
      refresh_token: saved.refresh_token,
    });
    const next = {
      ...refreshed,
      expires_at: Math.floor(Date.now() / 1000) + Number(refreshed.expires_in || 3600),
    } as Session;
    saveSession(next);
    return next;
  } catch {
    saveSession(null);
    return null;
  }
}

async function assertOwner(session: Session) {
  const query = new URLSearchParams({
    select: "user_id",
    user_id: "eq." + (session.user?.id || ""),
    role: "eq.owner",
  });
  const response = await fetch(supabaseUrl + "/rest/v1/user_roles?" + query, {
    headers: { apikey: anonKey, Authorization: "Bearer " + session.access_token },
  });
  if (!response.ok) throw new Error("Could not verify studio access. Please sign in again.");
  const roles = await response.json().catch(() => []);
  if (!Array.isArray(roles) || roles.length !== 1) {
    throw new Error("This account does not have studio owner access.");
  }
}

async function rpc<T>(session: Session, name: string, args: Record<string, unknown>) {
  let active = session;
  const request = (value: Session) => fetch(supabaseUrl + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: "Bearer " + value.access_token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  let response = await request(active);
  if (response.status === 401 && active.refresh_token) {
    const refreshed = await authRequest("token?grant_type=refresh_token", {
      refresh_token: active.refresh_token,
    });
    if (!refreshed.access_token || !refreshed.refresh_token) {
      throw new Error("Your studio session expired. Sign in again.");
    }
    active = {
      ...refreshed,
      expires_at: Math.floor(Date.now() / 1000) + Number(refreshed.expires_in || 3600),
    } as Session;
    saveSession(active);
    response = await request(active);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.details || data.hint || "The studio operation could not be completed.");
  }
  return { session: active, data: data as T };
}

function displayDate(value: string) {
  return new Intl.DateTimeFormat("en-ZA", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone,
  }).format(new Date(value + "T12:00:00+02:00"));
}

function displayDateTime(value: string) {
  return new Intl.DateTimeFormat("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(value));
}

type CustomerMessageChannel = "email" | "whatsapp";

function customerFirstName(value: string) {
  return value.trim().split(/\s+/)[0] || "there";
}

function canSendTransactionalEmail(item: EventEnquiry) {
  return Boolean(item.customer_email && item.customer_email_transactional_enabled);
}

function canSendTransactionalWhatsApp(item: EventEnquiry) {
  return Boolean(item.customer_phone && item.customer_whatsapp_transactional_enabled);
}

function buildEventQuoteCustomerMessage(
  item: EventEnquiry,
  quote: EventQuote,
  link: string,
  channel: CustomerMessageChannel,
) {
  const body = [
    `Hello ${customerFirstName(item.customer_name)},`,
    "",
    `Your quotation ${quote.quote_reference} for your ${item.event_type} event on ${displayDate(item.event_date)} is ready.`,
    "",
    "Review the itemised scope, agreed deposit, terms and expiry using this private link:",
    link,
    "",
    "You may accept or decline on that page. Accepting the quotation does not reserve the date. The studio will confirm the booking separately after checking the schedule.",
    "",
    "Kind regards,",
    "Catchy Brows Beauty Studio",
  ].join("\n");
  return channel === "email"
    ? `Subject: Your event quotation ${quote.quote_reference}\n\n${body}`
    : body;
}

function buildEventBookingCustomerMessage(
  item: EventEnquiry,
  quote: EventQuote,
  channel: CustomerMessageChannel,
) {
  const booking = quote.booking;
  if (!booking) return "";
  const venue = [item.venue_name, item.venue_address].filter(Boolean).join(", ");
  const body = [
    `Hello ${customerFirstName(item.customer_name)},`,
    "",
    `Your ${item.event_type} event booking is confirmed for ${displayDate(booking.event_date)}.`,
    booking.starts_at && booking.ends_at
      ? `Confirmed time: ${displayDateTime(booking.starts_at)} to ${displayDateTime(booking.ends_at)} SAST.`
      : null,
    venue ? `Venue: ${venue}.` : null,
    `Quoted amount: ${money(Number(quote.total_amount))}.`,
    booking.payment_deadline_at
      ? `Final payment deadline recorded for this booking: ${displayDateTime(booking.payment_deadline_at)} SAST.`
      : null,
    "",
    "Payment status is managed separately. This message is not a payment receipt. If you have already paid, please contact the studio so the payment can be checked against your booking.",
    "",
    "Kind regards,",
    "Catchy Brows Beauty Studio",
  ].filter((line): line is string => line !== null).join("\n");
  return channel === "email"
    ? `Subject: Your Catchy Brows Beauty Studio event booking is confirmed\n\n${body}`
    : body;
}

function statusLabel(value: EventEnquiry["status"]) {
  return value.replaceAll("_", " ").replace(/\b\w/g, letter => letter.toUpperCase());
}

export function OwnerEventEnquiryWorkspace() {
  const [session, setSession] = useState<Session | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>({ enquiries: [] });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [decliningId, setDecliningId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [quoteDrafts, setQuoteDrafts] = useState<Record<string, QuoteDraft>>({});
  const [quoteLinks, setQuoteLinks] = useState<Record<string, string>>({});
  const [quoteSavingId, setQuoteSavingId] = useState<string | null>(null);
  const [quoteLinkBusyId, setQuoteLinkBusyId] = useState<string | null>(null);
  const [bookingTimes, setBookingTimes] = useState<Record<string, BookingTimeDraft>>({});
  const [bookingSavingId, setBookingSavingId] = useState<string | null>(null);

  const load = useCallback(async (active: Session) => {
    const response = await rpc<Workspace>(active, "cbbs_owner_event_enquiry_workspace", {
      p_limit: 100,
    });
    const enquiries = Array.isArray(response.data?.enquiries) ? response.data.enquiries : [];
    setWorkspace({ enquiries });
    setError("");
    return response.session;
  }, []);

  const refresh = useCallback(async (active: Session) => {
    await assertOwner(active);
    return load(active);
  }, [load]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!configured) {
        if (mounted) setReady(true);
        return;
      }
      const saved = await currentSession();
      if (!mounted) return;
      if (saved) {
        setLoading(true);
        try {
          const next = await refresh(saved);
          if (mounted) setSession(next);
        } catch (cause) {
          saveSession(null);
          if (mounted) {
            setWorkspace({ enquiries: [] });
            setError(cause instanceof Error ? cause.message : "Studio access could not be verified.");
          }
        } finally {
          if (mounted) setLoading(false);
        }
      }
      if (mounted) setReady(true);
    })();
    return () => { mounted = false; };
  }, [refresh]);

  useEffect(() => {
    if (!session) return;
    const refreshOnFocus = () => {
      if (document.visibilityState === "visible") {
        void refresh(session).then(setSession).catch(cause => {
          setError(cause instanceof Error ? cause.message : "Could not refresh event enquiries.");
        });
      }
    };
    window.addEventListener("focus", refreshOnFocus);
    document.addEventListener("visibilitychange", refreshOnFocus);
    return () => {
      window.removeEventListener("focus", refreshOnFocus);
      document.removeEventListener("visibilitychange", refreshOnFocus);
    };
  }, [session, refresh]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (!configured) throw new Error("Studio access is not configured. Contact the site administrator.");
      const result = await authRequest("token?grant_type=password", {
        email: email.trim(),
        password,
      });
      if (!result.access_token || !result.refresh_token) {
        throw new Error("Sign-in did not return a valid session.");
      }
      const next = {
        ...result,
        expires_at: Math.floor(Date.now() / 1000) + Number(result.expires_in || 3600),
      } as Session;
      await assertOwner(next);
      const refreshed = await refresh(next);
      saveSession(refreshed);
      setSession(refreshed);
      setPassword("");
    } catch (cause) {
      saveSession(null);
      setSession(null);
      setWorkspace({ enquiries: [] });
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      if (session) {
        await fetch(supabaseUrl + "/auth/v1/logout", {
          method: "POST",
          headers: { apikey: anonKey, Authorization: "Bearer " + session.access_token },
        });
      }
    } finally {
      saveSession(null);
      setSession(null);
      setWorkspace({ enquiries: [] });
      setBusy(false);
    }
  }

  async function refreshNow() {
    if (!session || busy || loading) return;
    setLoading(true);
    setError("");
    try {
      const next = await refresh(session);
      setSession(next);
      setNotice("Event enquiries refreshed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not refresh event enquiries.");
    } finally {
      setLoading(false);
    }
  }

  async function updateStatus(item: EventEnquiry, status: "under_review" | "declined") {
    if (!session || savingId) return;
    const responseText = (notes[item.enquiry_id] ?? "").trim();
    if (status === "declined" && responseText.length < 3) {
      setError("Enter a reason before declining this event enquiry.");
      return;
    }
    setSavingId(item.enquiry_id);
    setError("");
    setNotice("");
    try {
      const result = await rpc(session, "cbbs_owner_set_event_enquiry_status", {
        p_enquiry_id: item.enquiry_id,
        p_status: status,
        p_owner_response: responseText || null,
      });
      setSession(result.session);
      const next = await refresh(result.session);
      setSession(next);
      setDecliningId(null);
      setNotice(status === "declined"
        ? "Event enquiry declined. The reason is recorded internally and has not been sent to the customer."
        : "Event enquiry moved to under review. No customer message was sent.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the event enquiry.");
    } finally {
      setSavingId(null);
    }
  }


  function updateQuoteDraft(item: EventEnquiry, patch: Partial<QuoteDraft>) {
    setQuoteDrafts(current => {
      const base = current[item.enquiry_id] ?? initialQuoteDraft(item);
      return { ...current, [item.enquiry_id]: { ...base, ...patch } };
    });
  }

  function updateQuoteDraftItem(item: EventEnquiry, index: number, patch: Partial<QuoteDraftItem>) {
    setQuoteDrafts(current => {
      const base = current[item.enquiry_id] ?? initialQuoteDraft(item);
      return {
        ...current,
        [item.enquiry_id]: {
          ...base,
          items: base.items.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line),
        },
      };
    });
  }

  function addQuoteDraftItem(item: EventEnquiry) {
    const draft = quoteDrafts[item.enquiry_id] ?? initialQuoteDraft(item);
    if (draft.items.length >= 50) {
      setError("A quote can contain no more than 50 line items.");
      return;
    }
    updateQuoteDraft(item, { items: [...draft.items, { description: "", quantity: "1", unitAmount: "" }] });
  }

  function removeQuoteDraftItem(item: EventEnquiry, index: number) {
    const draft = quoteDrafts[item.enquiry_id] ?? initialQuoteDraft(item);
    if (draft.items.length > 1) {
      updateQuoteDraft(item, { items: draft.items.filter((_, lineIndex) => lineIndex !== index) });
    }
  }

  async function createQuote(item: EventEnquiry) {
    if (!session || quoteSavingId) return;
    const draft = quoteDrafts[item.enquiry_id] ?? initialQuoteDraft(item);
    const items = draft.items.map(line => ({
      description: line.description.trim(),
      quantity: Number(line.quantity),
      unit_amount: Number(line.unitAmount),
    }));
    if (!items.length || items.length > 50 || items.some(line =>
      !line.description || line.description.length > 200 ||
      !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 1000 ||
      !Number.isFinite(line.unit_amount) || line.unit_amount < 0 ||
      Math.round(line.unit_amount * 100) !== line.unit_amount * 100
    )) {
      setError("Check each quote item: use a description, a whole-number quantity and an amount to two decimal places.");
      return;
    }
    if (items.reduce((total, line) => total + line.quantity * line.unit_amount, 0) <= 0) {
      setError("The quote total must be greater than R0.00.");
      return;
    }
    const deposit = Number(draft.depositPercentage);
    if (!Number.isFinite(deposit) || deposit <= 0 || deposit > 100 || Math.round(deposit * 100) !== deposit * 100) {
      setError("Enter the agreed deposit percentage between 0.01 and 100.00.");
      return;
    }

    let validUntil: string;
    try {
      validUntil = localSastInputToIso(draft.validUntil);
      if (new Date(validUntil).getTime() <= Date.now()) throw new Error("Quote expiry must be in the future.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enter a valid quote expiry.");
      return;
    }

    setQuoteSavingId(item.enquiry_id);
    setError("");
    setNotice("");
    try {
      const token = newQuoteToken();
      const tokenHash = await hashQuoteToken(token);
      const result = await rpc<{
        quote_id: string; quote_reference: string; total_amount: number;
        deposit_amount: number; valid_until: string; status: string;
      }>(session, "cbbs_owner_create_event_quote", {
        p_enquiry_id: item.enquiry_id,
        p_items: items,
        p_deposit_percentage: deposit,
        p_valid_until: validUntil,
        p_terms: draft.terms.trim() || null,
        p_token_hash: tokenHash,
      });
      setQuoteLinks(current => ({ ...current, [result.data.quote_id]: buildQuoteLink(token) }));
      const next = await refresh(result.session);
      setSession(next);
      setNotice("Quote " + result.data.quote_reference + " created. Copy the private link below and send it manually through the appropriate contact channel. No email or WhatsApp message was sent.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the event quote.");
    } finally {
      setQuoteSavingId(null);
    }
  }

  async function reissueQuoteLink(quote: EventQuote) {
    if (!session || quoteLinkBusyId) return;
    setQuoteLinkBusyId(quote.quote_id);
    setError("");
    setNotice("");
    try {
      const token = newQuoteToken();
      const tokenHash = await hashQuoteToken(token);
      const result = await rpc<{ status?: string }>(session, "cbbs_owner_reissue_event_quote_link", {
        p_quote_id: quote.quote_id,
        p_token_hash: tokenHash,
      });
      if (result.data.status === "expired") {
        const refreshed = await refresh(result.session);
        setSession(refreshed);
        setNotice("The previous quote has expired and its link has been revoked. The enquiry is back under review so you can prepare a revised quote.");
        return;
      }
      setQuoteLinks(current => ({ ...current, [quote.quote_id]: buildQuoteLink(token) }));
      const refreshed = await refresh(result.session);
      setSession(refreshed);
      setNotice("A new private link was generated. The previous link is invalidated. Copy this link and send it manually; no customer message was sent.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reissue the quote link.");
    } finally {
      setQuoteLinkBusyId(null);
    }
  }

  async function copyQuoteLink(quoteId: string) {
    const link = quoteLinks[quoteId];
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setNotice("Private quote link copied. Send it manually through the customer's appropriate contact channel.");
    } catch {
      setNotice("Select and copy the private link shown below. It has not been sent to the customer.");
    }
  }

  async function copyCustomerDraft(
    content: string,
    stage: "quotation" | "booking confirmation",
    channel: CustomerMessageChannel,
  ) {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setNotice(`${channel === "email" ? "Email" : "WhatsApp"} ${stage} draft copied. Nothing was sent or queued.`);
      setError("");
    } catch {
      setError("Clipboard access is unavailable. Select the message preview and copy it manually. Nothing was sent or queued.");
    }
  }

  async function confirmBooking(item: EventEnquiry, quote: EventQuote) {
    if (!session || bookingSavingId) return;
    const time = bookingTimes[quote.quote_id] ?? { startsAt: "", endsAt: "" };
    let startsAt: string;
    let endsAt: string;
    try {
      startsAt = localSastInputToIso(time.startsAt);
      endsAt = localSastInputToIso(time.endsAt);
      if (new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
        throw new Error("Event end time must be after the start time.");
      }
      const localStartDate = new Intl.DateTimeFormat("en-CA", {
        timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      }).format(new Date(startsAt));
      if (localStartDate !== item.event_date) throw new Error("Event start must be on the date accepted in the quote.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enter a valid event start and end time.");
      return;
    }

    setBookingSavingId(quote.quote_id);
    setError("");
    setNotice("");
    try {
      const result = await rpc(session, "cbbs_owner_confirm_event_booking", {
        p_quote_id: quote.quote_id,
        p_starts_at: startsAt,
        p_ends_at: endsAt,
      });
      const next = await refresh(result.session);
      setSession(next);
      setNotice("Event booking confirmed. The calendar is reserved and the full quoted amount is due by the seven-day final payment deadline. Payment is not collected here.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not confirm the event booking.");
    } finally {
      setBookingSavingId(null);
    }
  }

  const filtered = useMemo(
    () => workspace.enquiries.filter(item => filter === "all" || item.status === filter),
    [workspace.enquiries, filter],
  );
  const openCount = workspace.enquiries.filter(item =>
    item.status === "submitted" || item.status === "under_review"
  ).length;
  const acceptedPendingCount = workspace.enquiries.reduce(
    (total, item) => total + (item.quotes ?? []).filter(quote => quote.status === "accepted" && !quote.booking).length,
    0,
  );

  if (!ready) {
    return <div className="account-panel" role="status">Checking studio access…</div>;
  }

  if (!configured) {
    return (
      <div className="account-notice" role="status">
        <strong>Studio access is not configured.</strong>
        <p>The GitHub Pages build needs the Supabase project URL and public anon key. Never add a service-role key to this website.</p>
      </div>
    );
  }

  if (!session) {
    return (
      <section className="account-panel">
        <p className="eyebrow">Restricted studio access</p>
        <h2>Owner sign in</h2>
        <p className="account-muted">Only an account assigned the studio owner role can review event enquiries and customer contact details.</p>
        {error && <p className="account-error" role="alert">{error}</p>}
        <form className="account-form" onSubmit={signIn}>
          <label className="field-label">Owner email
            <input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} />
          </label>
          <label className="field-label">Password
            <input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />
          </label>
          <button className="button" type="submit" disabled={busy}>{busy ? "Verifying…" : "Sign in"}</button>
        </form>
      </section>
    );
  }

  return (
    <div className="account-shell owner-event-enquiry-shell">
      <section className="account-panel">
        <div className="account-panel-heading">
          <div>
            <p className="eyebrow">Owner workspace</p>
            <h2>Event enquiries</h2>
            <p>{openCount} awaiting review · {acceptedPendingCount} accepted quotes awaiting confirmation · Showing the latest {workspace.enquiries.length} enquiries</p>
          </div>
          <div className="inline-links">
            <button className="outline-button" type="button" onClick={refreshNow} disabled={busy || loading}>
              {loading ? "Refreshing…" : "Refresh"}
            </button>
            <button className="outline-button" type="button" onClick={signOut} disabled={busy}>Sign out</button>
          </div>
        </div>

        <div className="inline-links" aria-label="Filter event enquiries">
          {(["all", "submitted", "under_review", "declined", "quoted", "accepted", "withdrawn"] as Filter[]).map(value => (
            <button
              className="filter-chip"
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {value === "all" ? "All" : statusLabel(value)}
            </button>
          ))}
        </div>

        <p className="account-footnote">
          Quotes are shared manually through the appropriate contact channel. Customer acceptance is not a booking and does not reserve the date. Only owner confirmation checks the calendar, creates the booking and reserves the event. The full quote total is due by the seven-day final payment deadline; payment is not collected here.
        </p>

        {notice && <p className="account-message" role="status">{notice}</p>}
        {error && <p className="account-error" role="alert">{error}</p>}

        {filtered.length ? (
          <div className="account-appointments">
            {filtered.map(item => (
              <article className="account-appointment owner-event-enquiry" key={item.enquiry_id}>
                <div>
                  <span className="account-status">{statusLabel(item.status)} · Submitted {displayDateTime(item.created_at)}</span>
                  <h3>{item.event_type} · {displayDate(item.event_date)}</h3>
                  <p><strong>{item.customer_name}</strong> · Group of {item.group_size}</p>
                  {(item.customer_email || item.customer_phone) && (
                    <p>
                      {item.customer_email && <a href={"mailto:" + item.customer_email}>{item.customer_email}</a>}
                      {item.customer_email && item.customer_phone ? " · " : ""}
                      {item.customer_phone && <a href={"tel:" + item.customer_phone}>{item.customer_phone}</a>}
                    </p>
                  )}
                  {(item.venue_name || item.venue_address) && (
                    <p>{[item.venue_name, item.venue_address].filter(Boolean).join(" · ")}</p>
                  )}
                  {item.preferred_completion_time && <p>Preferred completion: {item.preferred_completion_time.slice(0, 5)} SAST</p>}
                  <p><strong>Requested services:</strong> {item.requested_services.join(", ")}</p>
                  {item.customer_message && <p><strong>Customer details:</strong> {item.customer_message}</p>}
                  {item.owner_response && <p><strong>Internal owner note:</strong> {item.owner_response}</p>}
                  {item.reviewed_at && <p>Last reviewed: {displayDateTime(item.reviewed_at)}</p>}
                </div>

                {(item.status === "submitted" || item.status === "under_review") && (
                  <div className="owner-event-enquiry-actions">
                    <label className="field-label">Internal note
                      <textarea
                        rows={2}
                        maxLength={2000}
                        value={notes[item.enquiry_id] ?? item.owner_response ?? ""}
                        onChange={event => setNotes(current => ({ ...current, [item.enquiry_id]: event.target.value }))}
                        placeholder="Private note for the studio team"
                      />
                    </label>
                    <div className="inline-links">
                      <button
                        className="outline-button"
                        type="button"
                        disabled={savingId === item.enquiry_id || Boolean(savingId)}
                        onClick={() => updateStatus(item, "under_review")}
                      >
                        {savingId === item.enquiry_id ? "Saving…" : item.status === "under_review" ? "Save review note" : "Mark under review"}
                      </button>
                      <button
                        className="outline-button"
                        type="button"
                        disabled={savingId === item.enquiry_id || Boolean(savingId)}
                        onClick={() => { setDecliningId(decliningId === item.enquiry_id ? null : item.enquiry_id); setError(""); }}
                      >
                        Decline
                      </button>
                    </div>
                    {decliningId === item.enquiry_id && (
                      <div className="account-notice">
                        <p><strong>Confirm decline</strong></p>
                        <p>This reason is stored in the owner workspace only. It will not be sent to the customer.</p>
                        <label className="field-label">Reason
                          <textarea
                            rows={3}
                            maxLength={2000}
                            value={notes[item.enquiry_id] ?? item.owner_response ?? ""}
                            onChange={event => setNotes(current => ({ ...current, [item.enquiry_id]: event.target.value }))}
                            placeholder="Why can the studio not support this event enquiry?"
                            required
                          />
                        </label>
                        <button
                          className="button"
                          type="button"
                          disabled={savingId === item.enquiry_id || Boolean(savingId)}
                          onClick={() => updateStatus(item, "declined")}
                        >
                          {savingId === item.enquiry_id ? "Saving…" : "Confirm decline"}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {item.status === "under_review" && (
                  <div className="owner-event-quote-editor">
                    <div className="owner-event-quote-heading">
                      <div>
                        <h4>Prepare an event quotation</h4>
                        <p>Use the agreed services and amounts. The customer can accept or decline through a private link.</p>
                      </div>
                    </div>
                    {(() => {
                      const draft = quoteDrafts[item.enquiry_id] ?? initialQuoteDraft(item);
                      const quoteTotal = draft.items.reduce((total, line) => {
                        const qty = Number(line.quantity);
                        const amount = Number(line.unitAmount);
                        return total + (Number.isInteger(qty) && qty > 0 && Number.isFinite(amount) ? qty * amount : 0);
                      }, 0);
                      return (
                        <div className="owner-event-quote-form">
                          {draft.items.map((line, index) => (
                            <div className="owner-event-quote-line" key={index}>
                              <label className="field-label owner-event-quote-description">Description
                                <input maxLength={200} value={line.description}
                                  onChange={event => updateQuoteDraftItem(item, index, { description: event.target.value })}
                                  placeholder="Service or agreed package" />
                              </label>
                              <label className="field-label">Quantity
                                <input type="number" min={1} max={1000} step={1} value={line.quantity}
                                  onChange={event => updateQuoteDraftItem(item, index, { quantity: event.target.value })} />
                              </label>
                              <label className="field-label">Unit amount (ZAR)
                                <input type="number" min={0} step="0.01" value={line.unitAmount}
                                  onChange={event => updateQuoteDraftItem(item, index, { unitAmount: event.target.value })}
                                  placeholder="0.00" />
                              </label>
                              <button className="outline-button owner-event-quote-remove" type="button"
                                disabled={draft.items.length <= 1 || Boolean(quoteSavingId)}
                                onClick={() => removeQuoteDraftItem(item, index)}>Remove</button>
                            </div>
                          ))}
                          <button className="outline-button" type="button"
                            disabled={draft.items.length >= 50 || Boolean(quoteSavingId)}
                            onClick={() => addQuoteDraftItem(item)}>Add quote line</button>

                          <div className="owner-event-quote-fields">
                            <label className="field-label">Agreed deposit percentage
                              <input type="number" min="0.01" max="100" step="0.01"
                                value={draft.depositPercentage}
                                onChange={event => updateQuoteDraft(item, { depositPercentage: event.target.value })}
                                placeholder="Enter agreed percentage" />
                            </label>
                            <label className="field-label">Quote expires (South African time)
                              <input type="datetime-local"
                                min={formatLocalInputSast(Date.now() + 60 * 1000)}
                                value={draft.validUntil}
                                onChange={event => updateQuoteDraft(item, { validUntil: event.target.value })} />
                            </label>
                            <label className="field-label owner-event-quote-terms">Quote terms (optional)
                              <textarea rows={3} maxLength={3000} value={draft.terms}
                                onChange={event => updateQuoteDraft(item, { terms: event.target.value })}
                                placeholder="Add the agreed scope, exclusions or conditions." />
                            </label>
                          </div>
                          <div className="owner-event-quote-total">
                            <span>Calculated quote total</span>
                            <strong>{money(quoteTotal)}</strong>
                          </div>
                          <p className="account-footnote">
                            Quote expiry cannot extend beyond the seven-day final payment deadline. The deposit percentage is part of the quote only; payment collection remains paused.
                          </p>
                          <button className="button" type="button"
                            disabled={quoteSavingId === item.enquiry_id || Boolean(quoteSavingId) || Boolean(bookingSavingId)}
                            onClick={() => createQuote(item)}>
                            {quoteSavingId === item.enquiry_id ? "Creating quote…" : "Create quote and private link"}
                          </button>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {(item.quotes ?? []).length > 0 && (
                  <div className="owner-event-quote-history">
                    <div className="owner-event-quote-heading">
                      <div>
                        <h4>Quotation history</h4>
                        <p>Customer acceptance requires a separate owner booking confirmation.</p>
                      </div>
                    </div>
                    {(item.quotes ?? []).map(quote => (
                      <section className="owner-event-quote-card" key={quote.quote_id}>
                        <div className="owner-event-quote-card-heading">
                          <div>
                            <span className="account-status">{quote.status.replaceAll("_", " ")}</span>
                            <h5>{quote.quote_reference}</h5>
                          </div>
                          <strong>{money(Number(quote.total_amount))}</strong>
                        </div>
                        <div className="owner-event-quote-card-meta">
                          <span>Deposit: {quote.deposit_percentage}% ({money(Number(quote.deposit_amount))})</span>
                          <span>Expires: {displayDateTime(quote.valid_until)}</span>
                        </div>
                        <div className="owner-event-quote-items">
                          {quote.items.map((line, index) => (
                            <div key={index}>
                              <span>{line.description} · {line.quantity} × {money(Number(line.unit_amount))}</span>
                              <strong>{money(Number(line.line_total))}</strong>
                            </div>
                          ))}
                        </div>
                        {quote.terms && <p className="owner-event-quote-terms-text"><strong>Terms:</strong> {quote.terms}</p>}
                        {quote.customer_response_note && <p className="owner-event-quote-terms-text"><strong>Customer response:</strong> {quote.customer_response_note}</p>}
                        {quote.status === "sent" && (
                          <div className="owner-event-quote-link">
                            {quoteLinks[quote.quote_id] ? (
                              <>
                                <label className="field-label">Private customer link
                                  <input readOnly value={quoteLinks[quote.quote_id]} onFocus={event => event.currentTarget.select()} />
                                </label>
                                <button className="outline-button" type="button" onClick={() => copyQuoteLink(quote.quote_id)}>Copy private link</button>
                              </>
                            ) : (
                              <>
                                <p>{quote.has_active_acceptance_link
                                  ? "An active private link exists, but its raw token is not stored. Generate a new link to share it again."
                                  : "The current acceptance link is unavailable. Generate a new link before sharing."}</p>
                                <button className="outline-button" type="button"
                                  disabled={quoteLinkBusyId === quote.quote_id || Boolean(quoteLinkBusyId)}
                                  onClick={() => reissueQuoteLink(quote)}>
                                  {quoteLinkBusyId === quote.quote_id ? "Generating…" : "Generate new private link"}
                                </button>
                              </>
                            )}
                            <p className="account-footnote">Copy the link and use a customer-approved transactional contact channel. Reissuing invalidates any older link. This workspace does not send or queue customer messages.</p>
                            {quoteLinks[quote.quote_id] && (
                              <div className="owner-event-customer-message">
                                <h6>Customer quotation message</h6>
                                <p>Transactional service update only. The email and WhatsApp copy actions below are controlled by the customer’s recorded transactional channel settings.</p>
                                <label className="field-label">Message preview
                                  <textarea rows={7} readOnly value={buildEventQuoteCustomerMessage(item, quote, quoteLinks[quote.quote_id], "whatsapp")} />
                                </label>
                                <div className="inline-links">
                                  {canSendTransactionalEmail(item) && (
                                    <button className="outline-button" type="button"
                                      onClick={() => copyCustomerDraft(buildEventQuoteCustomerMessage(item, quote, quoteLinks[quote.quote_id], "email"), "quotation", "email")}>
                                      Copy email draft
                                    </button>
                                  )}
                                  {canSendTransactionalWhatsApp(item) && (
                                    <button className="outline-button" type="button"
                                      onClick={() => copyCustomerDraft(buildEventQuoteCustomerMessage(item, quote, quoteLinks[quote.quote_id], "whatsapp"), "quotation", "whatsapp")}>
                                      Copy WhatsApp draft
                                    </button>
                                  )}
                                </div>
                                {!canSendTransactionalEmail(item) && !canSendTransactionalWhatsApp(item) && (
                                  <p className="account-footnote">No eligible transactional channel is recorded for this customer. Do not use a phone number alone as WhatsApp permission.</p>
                                )}
                                <p className="account-footnote">These drafts contain no promotion or marketing content. Direct-marketing consent is separate. Copying a draft does not send it or create a notification-outbox entry.</p>
                              </div>
                            )}
                          </div>
                        )}
                        {quote.status === "accepted" && !quote.booking && (
                          <div className="owner-event-booking-confirm">
                            <h5>Owner confirmation required</h5>
                            <p>The customer accepted this quote. Select the actual event start and end times. Confirmation will reserve the calendar and create the full-total payment obligation due seven days before the event.</p>
                            <div className="owner-event-quote-fields">
                              <label className="field-label">Event start (South African time)
                                <input type="datetime-local"
                                  value={(bookingTimes[quote.quote_id] ?? { startsAt: "", endsAt: "" }).startsAt}
                                  onChange={event => setBookingTimes(current => ({
                                    ...current,
                                    [quote.quote_id]: { ...(current[quote.quote_id] ?? { startsAt: "", endsAt: "" }), startsAt: event.target.value },
                                  }))} />
                              </label>
                              <label className="field-label">Event end (South African time)
                                <input type="datetime-local"
                                  value={(bookingTimes[quote.quote_id] ?? { startsAt: "", endsAt: "" }).endsAt}
                                  onChange={event => setBookingTimes(current => ({
                                    ...current,
                                    [quote.quote_id]: { ...(current[quote.quote_id] ?? { startsAt: "", endsAt: "" }), endsAt: event.target.value },
                                  }))} />
                              </label>
                            </div>
                            <button className="button" type="button"
                              disabled={bookingSavingId === quote.quote_id || Boolean(bookingSavingId)}
                              onClick={() => confirmBooking(item, quote)}>
                              {bookingSavingId === quote.quote_id ? "Confirming booking…" : "Confirm event booking"}
                            </button>
                            <p className="account-footnote">Confirmation may be rejected if the time overlaps another reservation or calendar block. Customer acceptance alone does not reserve the date.</p>
                          </div>
                        )}
                        {quote.booking && (
                          <div className="owner-event-booking-confirm">
                            <h5>Event booking {quote.booking.status.replaceAll("_", " ")}</h5>
                            <p>{quote.booking.starts_at ? displayDateTime(quote.booking.starts_at) : "Start time not set"} – {quote.booking.ends_at ? displayDateTime(quote.booking.ends_at) : "End time not set"}</p>
                            <p>Final payment deadline: {quote.booking.payment_deadline_at ? displayDateTime(quote.booking.payment_deadline_at) : "Not set"}</p>
                            {quote.booking.cancellation_reason && <p>Cancellation: {quote.booking.cancellation_reason}</p>}
                            {quote.booking.status === "confirmed" && (
                              <div className="owner-event-customer-message">
                                <h6>Customer booking confirmation message</h6>
                                <p>Use this only for the confirmed booking shown above. Payment status is not inferred from the booking record.</p>
                                <label className="field-label">Message preview
                                  <textarea rows={7} readOnly value={buildEventBookingCustomerMessage(item, quote, "whatsapp")} />
                                </label>
                                <div className="inline-links">
                                  {canSendTransactionalEmail(item) && (
                                    <button className="outline-button" type="button"
                                      onClick={() => copyCustomerDraft(buildEventBookingCustomerMessage(item, quote, "email"), "booking confirmation", "email")}>
                                      Copy email draft
                                    </button>
                                  )}
                                  {canSendTransactionalWhatsApp(item) && (
                                    <button className="outline-button" type="button"
                                      onClick={() => copyCustomerDraft(buildEventBookingCustomerMessage(item, quote, "whatsapp"), "booking confirmation", "whatsapp")}>
                                      Copy WhatsApp draft
                                    </button>
                                  )}
                                </div>
                                {!canSendTransactionalEmail(item) && !canSendTransactionalWhatsApp(item) && (
                                  <p className="account-footnote">No eligible transactional channel is recorded for this customer. Do not use a phone number alone as WhatsApp permission.</p>
                                )}
                                <p className="account-footnote">This is a transactional booking update, not a promotion or payment receipt. Direct-marketing consent is separate. Copying does not send or queue the message.</p>
                              </div>
                            )}
                          </div>
                        )}
                      </section>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <h2>No {filter === "all" ? "" : statusLabel(filter).toLowerCase() + " "}event enquiries</h2>
            <p>{filter === "all" ? "New online event enquiries will appear here after they pass the website security checks." : "There are no event enquiries in this status among the latest records."}</p>
          </div>
        )}
      </section>
    </div>
  );
}
