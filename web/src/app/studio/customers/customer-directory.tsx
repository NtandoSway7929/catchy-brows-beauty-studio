"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

type Session = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user?: { id: string; email?: string };
};

type Customer = {
  customer_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  customer_status: string;
  customer_created_at: string;
  appointment_count: number;
  latest_appointment_at: string | null;
  account_linked: boolean;
};

type CustomerProfileUpdate = {
  customer_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  customer_status: string;
  account_linked: boolean;
  updated_at: string;
};

type CustomerAuditEvent = {
  event_id: number;
  event_action: string;
  occurred_at: string;
  changed_fields: string[];
  previous_status: string | null;
  new_status: string | null;
  link_method: string | null;
};

type CustomerPossibleMatch = Customer & {
  match_reason: "email" | "phone" | "email_and_phone";
};

type CustomerConsentEvent = {
  event_id: number;
  channel: "email" | "whatsapp";
  purpose: "direct_marketing";
  decision: "granted" | "withdrawn";
  notice_version: string | null;
  source: string;
  recorded_at: string;
};

type ServiceItem = {
  service_name: string;
  price_label: string;
  minimum_amount: number;
  maximum_amount: number;
  agreed_amount: number | null;
  quantity: number;
};

type AppointmentHistory = {
  appointment_id: string;
  appointment_status: string;
  requested_start_at: string;
  requested_end_at: string | null;
  location_type: string;
  address: string | null;
  customer_message: string | null;
  owner_response: string | null;
  created_at: string;
  confirmed_at: string | null;
  completed_at: string | null;
  service_items: ServiceItem[];
};

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const storageKey = "cbbs.owner.session.v1";
const configured = Boolean(supabaseUrl && anonKey);

function readSession(): Session | null {
  try {
    const value = localStorage.getItem(storageKey);
    return value ? JSON.parse(value) as Session : null;
  } catch {
    return null;
  }
}

function saveSession(session: Session | null) {
  if (session) localStorage.setItem(storageKey, JSON.stringify(session));
  else localStorage.removeItem(storageKey);
}

async function authRequest(path: string, body?: unknown) {
  const response = await fetch(`${supabaseUrl}/auth/v1/${path}`, {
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
    user_id: `eq.${session.user?.id || ""}`,
    role: "eq.owner",
  });
  const response = await fetch(`${supabaseUrl}/rest/v1/user_roles?${query.toString()}`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}` },
  });
  if (!response.ok) throw new Error("Could not verify studio access. Please sign in again.");
  const roles = await response.json().catch(() => []);
  if (!Array.isArray(roles) || roles.length !== 1) {
    throw new Error("This account does not have studio owner access.");
  }
}

async function searchCustomers(session: Session, query: string): Promise<Customer[]> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_search_customers`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_search: query || null, p_limit: 50 }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.details || "Could not load the customer directory.");
  }
  return Array.isArray(data) ? data as Customer[] : [];
}

async function loadAppointmentHistory(session: Session, customerId: string): Promise<AppointmentHistory[]> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_customer_appointment_history`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_customer_id: customerId, p_limit: 100 }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.details || "Could not load this customer's appointment history.");
  }
  return Array.isArray(data) ? data as AppointmentHistory[] : [];
}

async function loadCustomerAuditHistory(session: Session, customerId: string): Promise<CustomerAuditEvent[]> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_customer_audit_history`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_customer_id: customerId, p_limit: 50 }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.details || "Could not load this customer's audit history.");
  }
  return Array.isArray(data) ? data as CustomerAuditEvent[] : [];
}

async function loadCustomerPossibleMatches(session: Session, customerId: string): Promise<CustomerPossibleMatch[]> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_customer_possible_matches`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_customer_id: customerId, p_limit: 20 }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.details || "Could not check for possible matching customer records.");
  }
  return Array.isArray(data) ? data as CustomerPossibleMatch[] : [];
}

async function loadCustomerConsentHistory(session: Session, customerId: string): Promise<CustomerConsentEvent[]> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_customer_consent_history`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_customer_id: customerId, p_limit: 50 }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.details || "Could not load customer consent evidence.");
  }
  return Array.isArray(data) ? data as CustomerConsentEvent[] : [];
}

async function recordCustomerMarketingConsent(
  session: Session,
  customerId: string,
  choice: { channel: string; decision: string; source: string; noticeVersion: string },
) {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_record_customer_marketing_consent`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_customer_id: customerId,
      p_channel: choice.channel,
      p_decision: choice.decision,
      p_source: choice.source,
      p_notice_version: choice.noticeVersion || null,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.details || "Could not record the customer marketing choice.");
  }
  if (!Array.isArray(data) || !data[0]) throw new Error("The database did not return the recorded consent event.");
  return data[0] as CustomerConsentEvent;
}

function formatMatchReason(reason: CustomerPossibleMatch["match_reason"]) {
  if (reason === "email_and_phone") return "Email and phone match";
  if (reason === "email") return "Email match";
  return "Phone match";
}

function currentConsentEvent(events: CustomerConsentEvent[], channel: CustomerConsentEvent["channel"]) {
  return events.find(event => event.channel === channel) ?? null;
}

function formatConsentSource(source: string) {
  const labels: Record<string, string> = {
    customer_form: "Customer form",
    customer_portal: "Customer portal",
    customer_email: "Customer email",
    customer_whatsapp: "Customer WhatsApp",
    customer_phone: "Customer phone call",
    in_person: "In person",
    owner_verified_evidence: "Owner-recorded verified evidence",
  };
  return labels[source] || "Recorded source";
}

function formatAuditAction(action: string) {
  if (action === "customer.profile_updated") return "Customer profile updated";
  if (action === "customer.account_linked") return "Customer account linked";
  return "Customer record updated";
}

function formatAuditField(field: string) {
  const labels: Record<string, string> = {
    full_name: "Name",
    email: "Email",
    phone: "Phone",
    status: "Status",
  };
  return labels[field] || "Customer details";
}

async function updateCustomerProfile(
  session: Session, customerId: string,
  profile: { full_name: string; email: string; phone: string; status: string },
): Promise<CustomerProfileUpdate> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_update_customer_profile`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_customer_id: customerId, p_full_name: profile.full_name,
      p_email: profile.email || null, p_phone: profile.phone || null, p_status: profile.status,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.details || "Could not save this customer profile.");
  if (!Array.isArray(data) || !data[0]) throw new Error("The database did not return the updated customer profile.");
  return data[0] as CustomerProfileUpdate;
}

function formatDate(value: string | null, includeTime = true) {
  if (!value) return "Not recorded";
  return new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium",
    ...(includeTime ? { timeStyle: "short" as const } : {}),
    timeZone: "Africa/Johannesburg",
  }).format(new Date(value));
}

function formatStatus(value: string) {
  return value.replaceAll("_", " ");
}

function formatServicePrice(item: ServiceItem) {
  if (item.agreed_amount !== null) {
    return `R${Number(item.agreed_amount).toFixed(2)}`;
  }
  const minimum = Number(item.minimum_amount);
  const maximum = Number(item.maximum_amount);
  return minimum === maximum
    ? `R${minimum.toFixed(2)}`
    : `R${minimum.toFixed(2)}–R${maximum.toFixed(2)}`;
}

export function CustomerDirectory() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [history, setHistory] = useState<AppointmentHistory[]>([]);
  const [auditHistory, setAuditHistory] = useState<CustomerAuditEvent[]>([]);
  const [possibleMatches, setPossibleMatches] = useState<CustomerPossibleMatch[]>([]);
  const [consentEvents, setConsentEvents] = useState<CustomerConsentEvent[]>([]);
  const [selected, setSelected] = useState<Customer | null>(null);
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [auditBusy, setAuditBusy] = useState(false);
  const [possibleMatchesBusy, setPossibleMatchesBusy] = useState(false);
  const [consentBusy, setConsentBusy] = useState(false);
  const [consentSaving, setConsentSaving] = useState(false);
  const [consentChannel, setConsentChannel] = useState("");
  const [consentDecision, setConsentDecision] = useState("");
  const [consentSource, setConsentSource] = useState("");
  const [consentNoticeVersion, setConsentNoticeVersion] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [profileEmail, setProfileEmail] = useState("");
  const [profilePhone, setProfilePhone] = useState("");
  const [profileStatus, setProfileStatus] = useState("active");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refresh = useCallback(async (active: Session, search = "") => {
    await assertOwner(active);
    const rows = await searchCustomers(active, search);
    setCustomers(rows);
    setAppliedQuery(search);
    setHistory([]);
    setAuditHistory([]);
    setPossibleMatches([]);
    setConsentEvents([]);
    setPossibleMatchesBusy(false);
    setConsentBusy(false);
    setConsentChannel("");
    setConsentDecision("");
    setConsentSource("");
    setConsentNoticeVersion("");
    setSelected(null);
  }, []);

  const openCustomer = useCallback(async (active: Session, customer: Customer) => {
    setSelected(customer);
    setProfileName(customer.full_name);
    setProfileEmail(customer.email || "");
    setProfilePhone(customer.phone || "");
    setProfileStatus(customer.customer_status);
    setHistory([]);
    setAuditHistory([]);
    setPossibleMatches([]);
    setConsentEvents([]);
    setConsentChannel("");
    setConsentDecision("");
    setConsentSource("");
    setConsentNoticeVersion("");
    setHistoryBusy(true);
    setAuditBusy(true);
    setPossibleMatchesBusy(true);
    setConsentBusy(true);
    setError("");
    const historyRequest = loadAppointmentHistory(active, customer.customer_id)
      .then(setHistory)
      .catch(reason => setError(reason instanceof Error ? reason.message : "Could not load appointment history."))
      .finally(() => setHistoryBusy(false));
    const auditRequest = loadCustomerAuditHistory(active, customer.customer_id)
      .then(setAuditHistory)
      .catch(reason => setError(reason instanceof Error ? reason.message : "Could not load customer audit history."))
      .finally(() => setAuditBusy(false));
    const matchesRequest = loadCustomerPossibleMatches(active, customer.customer_id)
      .then(setPossibleMatches)
      .catch(reason => setError(reason instanceof Error ? reason.message : "Could not check possible matching records."))
      .finally(() => setPossibleMatchesBusy(false));
    const consentRequest = loadCustomerConsentHistory(active, customer.customer_id)
      .then(setConsentEvents)
      .catch(reason => setError(reason instanceof Error ? reason.message : "Could not load customer consent evidence."))
      .finally(() => setConsentBusy(false));
    await Promise.all([historyRequest, auditRequest, matchesRequest, consentRequest]);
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
          await assertOwner(saved);
          const rows = await searchCustomers(saved, "");
          if (active) {
            setCustomers(rows);
            setSession(saved);
          }
        } catch (reason) {
          saveSession(null);
          if (active) setError(reason instanceof Error ? reason.message : "Studio access could not be verified.");
        }
      }
      if (active) setReady(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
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
      await refresh(next, "");
      saveSession(next);
      setSession(next);
      setPassword("");
      setMessage("Studio access verified.");
    } catch (reason) {
      saveSession(null);
      setSession(null);
      setCustomers([]);
      setError(reason instanceof Error ? reason.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await refresh(session, query.trim());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Customer search failed.");
    } finally {
      setBusy(false);
    }
  }

  async function submitCustomerConsent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || !selected) return;
    if (!consentChannel || !consentDecision || !consentSource) {
      setError("Choose the channel, customer decision and source before recording consent.");
      return;
    }
    if (consentDecision === "granted" && !consentNoticeVersion.trim()) {
      setError("A privacy notice version is required for a granted marketing choice.");
      return;
    }
    setConsentSaving(true);
    setError("");
    setMessage("");
    try {
      await recordCustomerMarketingConsent(session, selected.customer_id, {
        channel: consentChannel,
        decision: consentDecision,
        source: consentSource,
        noticeVersion: consentNoticeVersion.trim(),
      });
      setConsentEvents(await loadCustomerConsentHistory(session, selected.customer_id));
      setConsentChannel("");
      setConsentDecision("");
      setConsentSource("");
      setConsentNoticeVersion("");
      setMessage("Customer marketing choice recorded in the append-only evidence history. No message was sent.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not record the customer marketing choice.");
    } finally {
      setConsentSaving(false);
    }
  }

  async function submitCustomerProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || !selected) return;
    setProfileBusy(true);
    setError("");
    setMessage("");
    try {
      const saved = await updateCustomerProfile(session, selected.customer_id, {
        full_name: profileName.trim(), email: profileEmail.trim(),
        phone: profilePhone.trim(), status: profileStatus,
      });
      const updated: Customer = {
        ...selected, full_name: saved.full_name, email: saved.email,
        phone: saved.phone, customer_status: saved.customer_status,
        account_linked: saved.account_linked,
      };
      setSelected(updated);
      setCustomers(current => current.map(customer =>
        customer.customer_id === updated.customer_id ? updated : customer
      ));
      setMessage("Customer profile saved. The change has been recorded in the studio audit trail.");
      try {
        setAuditHistory(await loadCustomerAuditHistory(session, updated.customer_id));
      } catch {
        setError("Profile saved, but the customer activity timeline could not be refreshed.");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save this customer profile.");
    } finally {
      setProfileBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      if (session) {
        await fetch(`${supabaseUrl}/auth/v1/logout`, {
          method: "POST",
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${session.access_token}`,
          },
        });
      }
    } finally {
      saveSession(null);
      setSession(null);
      setCustomers([]);
      setHistory([]);
      setAuditHistory([]);
      setPossibleMatches([]);
      setConsentEvents([]);
      setPossibleMatchesBusy(false);
      setConsentBusy(false);
      setConsentChannel("");
      setConsentDecision("");
      setConsentSource("");
      setConsentNoticeVersion("");
      setSelected(null);
      setBusy(false);
      setMessage("You have signed out.");
    }
  }

  if (!ready) return <div className="account-panel" aria-live="polite">Checking studio access…</div>;

  return <div className="account-shell customer-directory-shell">
    {!configured && <div className="account-notice" role="status">
      <strong>Studio access is not configured.</strong>
      <p>The GitHub Pages build needs the CBBS Supabase URL and public anon key. A service-role key must never be placed in this website.</p>
    </div>}

    {!session ? <section className="account-panel">
      <div className="account-panel-heading">
        <div>
          <p className="eyebrow">Owner workspace</p>
          <h2>Customer directory</h2>
          <p>Sign in with the studio owner account to view customer records and booking history.</p>
        </div>
      </div>
      <form className="account-form" onSubmit={signIn}>
        <label className="field-label">Owner email
          <input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} />
        </label>
        <label className="field-label">Password
          <input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />
        </label>
        <button className="button" type="submit" disabled={busy || !configured}>
          {busy ? "Verifying…" : "Sign in"}
        </button>
      </form>
    </section> : <>
      <section className="account-panel">
        <div className="account-panel-heading">
          <div>
            <p className="eyebrow">Owner workspace</p>
            <h2>Customer directory</h2>
            <p>{session.user?.email}</p>
          </div>
          <button className="outline-button" type="button" onClick={signOut} disabled={busy}>Sign out</button>
        </div>
        <form className="customer-search-form" onSubmit={submitSearch}>
          <label className="field-label" htmlFor="cbbs-customer-search">Search by customer name, email or phone</label>
          <div className="customer-search-controls">
            <input
              id="cbbs-customer-search"
              type="search"
              maxLength={120}
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="Enter a name, email or phone number"
            />
            <button className="button" type="submit" disabled={busy}>
              {busy ? "Searching…" : "Search"}
            </button>
            <button className="outline-button" type="button" disabled={busy} onClick={() => { setQuery(""); void refresh(session, "").catch(reason => setError(reason instanceof Error ? reason.message : "Could not reload customers.")); }}>
              Clear
            </button>
          </div>
        </form>
        <p className="account-muted">{customers.length} customer record{customers.length === 1 ? "" : "s"} shown{appliedQuery ? ` for “${appliedQuery}”` : ""}. A maximum of 50 records are returned per search.</p>
        {customers.length ? <div className="customer-directory-list">
          {customers.map(customer => <button
            type="button"
            className={`customer-directory-record${selected?.customer_id === customer.customer_id ? " is-selected" : ""}`}
            key={customer.customer_id}
            aria-pressed={selected?.customer_id === customer.customer_id}
            onClick={() => void openCustomer(session, customer)}
          >
            <span className="customer-directory-record-main">
              <strong>{customer.full_name}</strong>
              <span>{customer.email || customer.phone || "No contact details"}</span>
              <span className="customer-directory-meta">
                {customer.customer_status} · {customer.appointment_count} appointment{customer.appointment_count === 1 ? "" : "s"}
              </span>
            </span>
            <span className="customer-directory-record-side">
              <span>{customer.account_linked ? "Account linked" : "Guest record"}</span>
              <span>View history</span>
            </span>
          </button>)}
        </div> : <div className="empty-state">
          <h3>No customer records found</h3>
          <p>Try a different name, email or phone number. New guest appointment requests appear here after the database has received them.</p>
        </div>}
      </section>

      {selected && <section className="account-panel">
        <div className="account-panel-heading">
          <div>
            <p className="eyebrow">Customer record</p>
            <h2>{selected.full_name}</h2>
            <p>{selected.email || "No email recorded"}{selected.phone ? ` · ${selected.phone}` : ""}</p>
          </div>
          <span className="account-status">{selected.account_linked ? "Account linked" : "Guest record"}</span>
        </div>
        <div className="customer-profile-facts">
          <div><span>Customer status</span><strong>{formatStatus(selected.customer_status)}</strong></div>
          <div><span>Customer since</span><strong>{formatDate(selected.customer_created_at, false)}</strong></div>
          <div><span>Total appointments</span><strong>{selected.appointment_count}</strong></div>
          <div><span>Latest requested date</span><strong>{formatDate(selected.latest_appointment_at)}</strong></div>
        </div>
        <div className="customer-history-heading">
          <h3>Possible matching records</h3>
          <span>{possibleMatchesBusy ? "Checking…" : `${possibleMatches.length} possible match${possibleMatches.length === 1 ? "" : "es"}`}</span>
        </div>
        <p className="account-muted customer-match-disclaimer">
          These records share an exact normalised email or phone number. A match is only a review prompt: families may share contact details, so it does not prove the records belong to the same person. Nothing is merged or changed here.
        </p>
        {possibleMatchesBusy ? <p className="account-muted" aria-live="polite">Checking matching contact details…</p>
          : possibleMatches.length ? <div className="customer-match-list">
            {possibleMatches.map(match => <button
              type="button"
              className="customer-directory-record customer-match-record"
              key={match.customer_id}
              onClick={() => { if (session) void openCustomer(session, match); }}
            >
              <span className="customer-directory-record-main">
                <strong>{match.full_name}</strong>
                <span>{match.email || match.phone || "No contact details"}</span>
                <span className="customer-match-reason">{formatMatchReason(match.match_reason)}</span>
                <span className="customer-directory-meta">
                  {formatStatus(match.customer_status)} · {match.appointment_count} appointment{match.appointment_count === 1 ? "" : "s"}
                </span>
              </span>
              <span className="customer-directory-record-side">
                <span>{match.account_linked ? "Account linked" : "Guest record"}</span>
                <span>Review record</span>
              </span>
            </button>)}
          </div> : <p className="account-muted customer-match-empty">No other customer records share either normalised contact value with this record.</p>}
        <div className="customer-history-heading">
          <h3>Contact details and status</h3>
          <span>Owner-managed</span>
        </div>
        <form className="customer-profile-form" onSubmit={submitCustomerProfile}>
          <label className="field-label" htmlFor="cbbs-profile-name">Customer name
            <input id="cbbs-profile-name" type="text" minLength={2} maxLength={160}
              autoComplete="name" required value={profileName}
              onChange={event => setProfileName(event.target.value)} />
          </label>
          <label className="field-label" htmlFor="cbbs-profile-email">Email address
            <input id="cbbs-profile-email" type="email" maxLength={254} autoComplete="email"
              value={profileEmail} disabled={selected.account_linked}
              onChange={event => setProfileEmail(event.target.value)} />
          </label>
          <label className="field-label" htmlFor="cbbs-profile-phone">Phone number
            <input id="cbbs-profile-phone" type="tel" maxLength={24} autoComplete="tel"
              pattern="[+0-9(). -]{7,24}" value={profilePhone}
              onChange={event => setProfilePhone(event.target.value)} />
          </label>
          <label className="field-label" htmlFor="cbbs-profile-status">Customer status
            <select id="cbbs-profile-status" value={profileStatus}
              onChange={event => setProfileStatus(event.target.value)}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="archived">Archived</option>
            </select>
          </label>
          {selected.account_linked && <p className="account-muted customer-profile-note">
            This customer has a linked account. Its email is read-only here so the verified sign-in address is not broken. A separate verified email-change process is required.
          </p>}
          <div className="customer-profile-actions">
            <button className="button" type="submit" disabled={profileBusy}>
              {profileBusy ? "Saving…" : "Save customer profile"}
            </button>
          </div>
        </form>
        <div className="customer-history-heading">
          <h3>Direct marketing preferences</h3>
          <span>{consentBusy ? "Loading evidence…" : `${consentEvents.length} recorded event${consentEvents.length === 1 ? "" : "s"}`}</span>
        </div>
        <p className="account-muted customer-consent-disclaimer">
          These preferences cover direct marketing only, not appointment confirmations or other service-related messages. The older customer consent timestamps do not contain their source or notice version, so they are not treated as verified choices in this evidence register.
        </p>
        <div className="customer-consent-current">
          {(["email", "whatsapp"] as const).map(channel => {
            const latest = currentConsentEvent(consentEvents, channel);
            return <div className="customer-consent-card" key={channel}>
              <span>{channel === "email" ? "Email marketing" : "WhatsApp marketing"}</span>
              <strong>{latest?.decision === "granted" ? "Recorded as granted" : latest?.decision === "withdrawn" ? "Recorded as withdrawn" : "No recorded choice"}</strong>
              <small>{latest ? `Last evidence: ${formatDate(latest.recorded_at)}` : "No verified event in the new register"}</small>
            </div>;
          })}
        </div>
        <form className="customer-consent-form" onSubmit={submitCustomerConsent}>
          <h4>Record an explicit customer choice</h4>
          <p className="account-muted">Record only a choice the customer has actually made. The source describes how the choice was received; the database records the signed-in owner who entered it.</p>
          <label className="field-label" htmlFor="cbbs-consent-channel">Marketing channel
            <select id="cbbs-consent-channel" value={consentChannel} required onChange={event => setConsentChannel(event.target.value)}>
              <option value="" disabled>Select a channel</option>
              <option value="email">Email</option>
              <option value="whatsapp">WhatsApp</option>
            </select>
          </label>
          <label className="field-label" htmlFor="cbbs-consent-decision">Customer decision
            <select id="cbbs-consent-decision" value={consentDecision} required onChange={event => setConsentDecision(event.target.value)}>
              <option value="" disabled>Select the customer's choice</option>
              <option value="granted">Explicitly opted in</option>
              <option value="withdrawn">Withdrew / declined marketing</option>
            </select>
          </label>
          <label className="field-label" htmlFor="cbbs-consent-source">How the choice was received
            <select id="cbbs-consent-source" value={consentSource} required onChange={event => setConsentSource(event.target.value)}>
              <option value="" disabled>Select the source</option>
              <option value="customer_form">Customer form</option>
              <option value="customer_portal">Customer portal</option>
              <option value="customer_email">Customer email</option>
              <option value="customer_whatsapp">Customer WhatsApp</option>
              <option value="customer_phone">Customer phone call</option>
              <option value="in_person">In person</option>
              <option value="owner_verified_evidence">Owner-recorded verified evidence</option>
            </select>
          </label>
          <label className="field-label" htmlFor="cbbs-consent-notice-version">Privacy notice version
            <input id="cbbs-consent-notice-version" type="text" maxLength={64}
              pattern="[A-Za-z0-9._-]{1,64}"
              placeholder={consentDecision === "granted" ? "Required for an opt-in" : "Required only for an opt-in"}
              value={consentNoticeVersion}
              required={consentDecision === "granted"}
              onChange={event => setConsentNoticeVersion(event.target.value)} />
          </label>
          <div className="customer-consent-actions">
            <button className="button" type="submit" disabled={consentSaving || consentBusy}>
              {consentSaving ? "Recording…" : "Record customer choice"}
            </button>
          </div>
        </form>
        <div className="customer-history-heading">
          <h3>Consent evidence history</h3>
          <span>{consentBusy ? "Loading…" : `${consentEvents.length} shown`}</span>
        </div>
        {consentBusy ? <p className="account-muted" aria-live="polite">Loading consent evidence…</p>
          : consentEvents.length ? <ol className="customer-audit-list">
            {consentEvents.map(event => <li className="customer-audit-item" key={event.event_id}>
              <div className="customer-audit-item-heading">
                <strong>{event.channel === "email" ? "Email" : "WhatsApp"} marketing: {event.decision === "granted" ? "Granted" : "Withdrawn"}</strong>
                <time dateTime={event.recorded_at}>{formatDate(event.recorded_at)}</time>
              </div>
              <p>Source: {formatConsentSource(event.source)}</p>
              {event.notice_version && <p>Privacy notice version: {event.notice_version}</p>}
            </li>)}
          </ol> : <p className="account-muted customer-audit-empty">No explicit marketing-choice evidence has been recorded in the new register.</p>}
        <p className="customer-consent-warning">
          Evidence capture only: the current notification outbox worker has not yet been changed to check this register. This screen does not send messages or guarantee that marketing delivery is suppressed after withdrawal.
        </p>
        <div className="customer-history-heading">
          <h3>Customer activity</h3>
          <span>{auditBusy ? "Loading…" : `${auditHistory.length} event${auditHistory.length === 1 ? "" : "s"}`}</span>
        </div>
        {auditBusy ? <p className="account-muted" aria-live="polite">Loading customer activity…</p>
          : auditHistory.length ? <ol className="customer-audit-list">
            {auditHistory.map(event => <li className="customer-audit-item" key={event.event_id}>
              <div className="customer-audit-item-heading">
                <strong>{formatAuditAction(event.event_action)}</strong>
                <time dateTime={event.occurred_at}>{formatDate(event.occurred_at)}</time>
              </div>
              {event.changed_fields.length > 0 && <p>Changed: {event.changed_fields.map(formatAuditField).join(", ")}</p>}
              {event.previous_status && event.new_status && <p>Status: {formatStatus(event.previous_status)} to {formatStatus(event.new_status)}</p>}
              {event.link_method === "verified_email_match" && <p>Link method: verified email match</p>}
            </li>)}
          </ol> : <p className="account-muted customer-audit-empty">No profile or account-link activity has been recorded for this customer.</p>}
        <div className="customer-history-heading">
          <h3>Appointment history</h3>
          <span>{historyBusy ? "Loading…" : `${history.length} shown`}</span>
        </div>
        {historyBusy ? <p className="account-muted" aria-live="polite">Loading customer appointment history…</p>
          : history.length ? <div className="account-appointments">
            {history.map(appointment => <article className="account-appointment" key={appointment.appointment_id}>
              <div className="customer-history-summary">
                <div>
                  <span className="account-status">{formatStatus(appointment.appointment_status)}</span>
                  <h4>{formatDate(appointment.requested_start_at)}</h4>
                  <p>Requested window ends: {formatDate(appointment.requested_end_at)}</p>
                </div>
                <span className="customer-history-created">Received {formatDate(appointment.created_at)}</span>
              </div>
              <div className="account-reschedule">
                <strong>Location</strong>
                <p>{formatStatus(appointment.location_type)}{appointment.address ? ` · ${appointment.address}` : ""}</p>
                {appointment.service_items.length > 0 && <>
                  <strong>Services requested</strong>
                  <ul>{appointment.service_items.map((item, index) => <li key={`${item.service_name}-${index}`}>
                    {item.quantity > 1 ? `${item.quantity} × ` : ""}{item.service_name} · {item.price_label} ({formatServicePrice(item)})
                  </li>)}</ul>
                </>}
                {appointment.customer_message && <><strong>Customer message</strong><p>{appointment.customer_message}</p></>}
                {appointment.owner_response && <><strong>Studio response</strong><p>{appointment.owner_response}</p></>}
                {appointment.confirmed_at && <p>Confirmed {formatDate(appointment.confirmed_at)}</p>}
                {appointment.completed_at && <p>Completed {formatDate(appointment.completed_at)}</p>}
              </div>
            </article>)}
          </div> : <div className="empty-state">
            <h3>No appointment history</h3>
            <p>This customer record does not have any appointment requests yet.</p>
          </div>}
      </section>}
    </>}

    {error && <p className="account-error" role="alert">{error}</p>}
    {message && <p className="account-message" role="status">{message}</p>}
  </div>;
}
