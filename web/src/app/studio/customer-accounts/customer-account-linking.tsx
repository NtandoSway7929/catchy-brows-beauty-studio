"use client";

import { clearOwnerSession } from "@/lib/browser-session";
import { brokerFetch, getBrokerSession, getOwnerMfaStatus, signInWithBroker, signOutWithBroker, type CbbsSession } from "@/lib/cbbs-api";
import { FormEvent, useCallback, useEffect, useState } from "react";

type Session = CbbsSession;

type EligibleCustomer = {
  customer_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  created_at: string;
};

const configured = true;



async function currentSession(): Promise<Session | null> {
  try { return await getBrokerSession(); } catch { return null; }
}

async function assertOwner(_session: Session) {
  const status = await getOwnerMfaStatus();
  if (!status.is_owner || !status.access_granted || status.current_aal !== "aal2") {
    throw new Error("This account does not currently have verified studio owner access.");
  }
}

async function loadEligibleCustomers(_session: Session): Promise<EligibleCustomer[]> {
  const response = await brokerFetch("/api/owner/rpc/cbbs_owner_list_customers_pending_account_link", {
    method: "POST",
    body: "{}",
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error("Could not load eligible customer accounts.");
  return Array.isArray(data) ? data as EligibleCustomer[] : [];
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium",
    timeZone: "Africa/Johannesburg",
  }).format(new Date(value));
}

export function CustomerAccountLinking() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [customers, setCustomers] = useState<EligibleCustomer[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refresh = useCallback(async (active: Session) => {
    await assertOwner(active);
    const rows = await loadEligibleCustomers(active);
    setCustomers(rows);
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
        } catch (reason) {
          clearOwnerSession();
          if (active) setError(reason instanceof Error ? reason.message : "Studio access could not be verified.");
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
      await refresh(next);
      clearOwnerSession();
      setSession(next);
      setPassword("");
      setMessage("Studio access verified.");
    } catch (reason) {
      clearOwnerSession();
      setSession(null);
      setCustomers([]);
      setError(reason instanceof Error ? reason.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function linkCustomer(customer: EligibleCustomer) {
    if (!session) return;
    setWorkingId(customer.customer_id);
    setError("");
    setMessage("");
    try {
      const response = await brokerFetch("/api/owner/rpc/cbbs_owner_link_customer_account_by_verified_email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_customer_id: customer.customer_id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.message || data.details || "The customer account could not be linked.");
      }
      await refresh(session);
      setMessage(`The verified account matching ${customer.email} has been linked to ${customer.full_name}'s customer record.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not link this customer account.");
    } finally {
      setWorkingId(null);
    }
  }

  async function signOut() {
  setBusy(true);
  try { await signOutWithBroker(); }
  finally {
    clearOwnerSession();
    setSession(null);
    setCustomers([]);
    setBusy(false);
    setMessage("You have signed out.");
  }
}

  if (!ready) {
    return <div className="account-panel" aria-live="polite">Checking studio access…</div>;
  }

  return <div className="account-shell">
    {!configured && <div className="account-notice" role="status">
      <strong>Studio access is not configured.</strong>
      <p>The GitHub Pages build needs the CBBS Supabase URL and public anon key. A service-role key must never be placed in this website.</p>
    </div>}

    {!session ? <section className="account-panel">
      <div className="account-panel-heading">
        <div>
          <p className="eyebrow">Owner workspace</p>
          <h2>Customer account linking</h2>
          <p>Sign in with the studio owner account to view verified email matches.</p>
        </div>
      </div>
      <form className="request-form" onSubmit={signIn}>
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
    </section> : <section className="account-panel">
      <div className="account-panel-heading">
        <div>
          <p className="eyebrow">Owner workspace</p>
          <h2>Eligible customer accounts</h2>
          <p>{session.user?.email}</p>
        </div>
        <button className="outline-button" type="button" onClick={signOut} disabled={busy}>Sign out</button>
      </div>
      <p className="account-muted">
        Only existing customer records with exactly one verified Supabase account matching the recorded email are shown. The customer’s Auth identity is resolved inside the database and is never sent to this page.
      </p>
      {customers.length ? <div className="account-appointments">
        {customers.map(customer => <article className="account-appointment" key={customer.customer_id}>
          <div>
            <span className="account-status">Verified email match</span>
            <h3>{customer.full_name}</h3>
            <p>{customer.email}</p>
            {customer.phone && <p>{customer.phone}</p>}
            <p>Customer record created {formatDate(customer.created_at)}</p>
          </div>
          <div className="account-reschedule-form">
            <p className="account-muted">Linking gives the verified account access to this customer’s own appointment history through the customer portal. It does not send an invitation or change the customer’s password.</p>
            <button
              className="button"
              type="button"
              disabled={busy || workingId !== null}
              onClick={() => linkCustomer(customer)}
            >
              {workingId === customer.customer_id ? "Linking…" : "Link verified account"}
            </button>
          </div>
        </article>)}
      </div> : <div className="empty-state">
        <h3>No eligible customer accounts</h3>
        <p>There are no unlinked customer records with a unique, verified account using the same email address. Customers must register and verify that email before they can be linked here.</p>
      </div>}
    </section>}

    {error && <p className="account-error" role="alert">{error}</p>}
    {message && <p className="account-message" role="status">{message}</p>}
  </div>;
}
