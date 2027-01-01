"use client";

import {
  createMfaChallenge,
  enrolTotpFactor,
  getBrokerSession,
  getOwnerMfaStatus,
  listMfaFactors,
  removePendingMfaFactor,
  signInWithBroker,
  signOutWithBroker,
  verifyMfaChallenge,
} from "@/lib/cbbs-api";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";

type Session = { user: { id: string; email?: string } };

type MfaFactor = {
  id: string;
  factor_type: string;
  status: string;
  friendly_name?: string;
};

type MfaStatus = {
  is_owner: boolean;
  current_aal: string;
  required_aal: string;
  access_granted: boolean;
};

const configured = true;

function asSession(value: Record<string, unknown>, previous?: Session): Session {
  const user = value.user && typeof value.user === "object"
    ? value.user as Session["user"]
    : previous?.user;
  if (!user || typeof user.id !== "string") {
    throw new Error("The secure CBBS service did not return a valid account identity.");
  }
  return { user };
}

async function currentSession(): Promise<Session | null> {
  return getBrokerSession();
}

async function readMfaStatus(): Promise<MfaStatus> {
  return getOwnerMfaStatus();
}

async function readFactors(_session?: Session): Promise<MfaFactor[]> {
  const data = await listMfaFactors();
  return data.all;
}

async function authRequest(
  path: string,
  method: "GET" | "POST" | "DELETE" = "POST",
  body?: unknown,
): Promise<Record<string, unknown>> {
  if (path === "token?grant_type=password" && method === "POST") {
    return await signInWithBroker(
      String((body as Record<string, unknown> | undefined)?.email ?? ""),
      String((body as Record<string, unknown> | undefined)?.password ?? ""),
    ) as unknown as Record<string, unknown>;
  }
  if (path === "factors" && method === "GET") {
    return await listMfaFactors() as unknown as Record<string, unknown>;
  }
  if (path === "factors" && method === "POST") {
    return await enrolTotpFactor(String((body as Record<string, unknown> | undefined)?.friendly_name ?? "CBBS studio owner")) as unknown as Record<string, unknown>;
  }
  const factorRoute = path.match(/^factors\/([^/]+)(?:\/(challenge|verify))?$/);
  if (factorRoute) {
    const [, factorId, action] = factorRoute;
    if (action === "challenge" && method === "POST") {
      return await createMfaChallenge(factorId) as unknown as Record<string, unknown>;
    }
    if (action === "verify" && method === "POST") {
      const values = body as Record<string, unknown> | undefined;
      return await verifyMfaChallenge(factorId, String(values?.challenge_id ?? ""), String(values?.code ?? "")) as unknown as Record<string, unknown>;
    }
    if (!action && method === "DELETE") {
      await removePendingMfaFactor(factorId);
      return {};
    }
  }
  throw new Error("This authentication operation is not available through the CBBS session broker.");
}

export function OwnerMfaManager() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [factors, setFactors] = useState<MfaFactor[]>([]);
  const [selectedFactorId, setSelectedFactorId] = useState("");
  const [verifyCode, setVerifyCode] = useState("");
  const [enrollingFactorId, setEnrollingFactorId] = useState("");
  const [qrCode, setQrCode] = useState("");
  const [manualSecret, setManualSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadAccountState = useCallback(async (active: Session) => {
    const nextStatus = await readMfaStatus();
    const nextFactors = await readFactors();
    setStatus(nextStatus);
    setFactors(nextFactors);
    const verifiedTotp = nextFactors.find((factor) => factor.factor_type === "totp" && factor.status === "verified");
    setSelectedFactorId((current) =>
      nextFactors.some((factor) => factor.id === current && factor.factor_type === "totp" && factor.status === "verified")
        ? current
        : verifiedTotp?.id ?? "",
    );
    setSession(active);
    return nextStatus;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!configured) {
        await Promise.resolve();
        if (active) setReady(true);
        return;
      }
      const saved = await currentSession();
      if (!active) return;
      if (saved) {
        try {
          await loadAccountState(saved);
        } catch (cause) {
              if (active) {
            setSession(null);
            setStatus(null);
            setFactors([]);
            setError(cause instanceof Error ? cause.message : "Signed-in account status could not be verified.");
          }
        }
      }
      if (active) setReady(true);
    })();
    return () => { active = false; };
  }, [loadAccountState]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (!configured) throw new Error("Studio authentication is not configured.");
      const result = await authRequest("token?grant_type=password", "POST", {
        email: email.trim(),
        password,
      });
      const next = asSession(result);
      const nextStatus = await loadAccountState(next);
      setPassword("");
      setMessage(nextStatus.access_granted
        ? "Owner access verified with multi-factor authentication."
        : !nextStatus.is_owner && nextStatus.current_aal === "aal2"
          ? "Authenticator already verified. An authorised administrator must assign the owner role before studio operations can be accessed."
          : !nextStatus.is_owner
            ? "Account verified. Complete authenticator setup before an administrator assigns owner access."
            : "Owner identity verified. Complete the authenticator step below to unlock studio access.");
    } catch (cause) {
      setSession(null);
      setStatus(null);
      setFactors([]);
      setPassword("");
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function refreshAccountState() {
    if (!session || busy) return;
    setBusy(true);
    setError("");
    try {
      const latest = await currentSession();
      if (!latest) throw new Error("Your session expired. Sign in again.");
      const nextStatus = await loadAccountState(latest);
      setMessage(nextStatus.access_granted
        ? "Studio access is secured by AAL2."
        : nextStatus.is_owner
          ? "The account still needs a verified second factor."
          : "The account still needs the owner role assignment by an authorised administrator.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not refresh MFA status.");
    } finally {
      setBusy(false);
    }
  }

  async function startEnrollment() {
    if (!session || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await authRequest("factors", "POST", {
        factor_type: "totp",
        friendly_name: "CBBS studio owner",
        issuer: "Catchy Brows Beauty Studio",
      });
      const factorId = result.id;
      const totp = result.totp as { qr_code?: string; secret?: string } | undefined;
      if (typeof factorId !== "string" || !totp || typeof totp.qr_code !== "string" || typeof totp.secret !== "string") {
        throw new Error("Supabase Auth did not return the expected authenticator setup details.");
      }
      // Refresh the factor list so cancelling setup leaves the unverified factor
      // visible and removable instead of silently allowing duplicate enrolments.
      setFactors(await readFactors(session));
      setEnrollingFactorId(factorId);
      setQrCode(totp.qr_code);
      setManualSecret(totp.secret);
      setVerifyCode("");
      setMessage("Scan this QR code with your authenticator app, then enter its current code below. Keep the manual secret private.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start authenticator setup.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyFactor(factorId: string) {
    if (!session || busy) return;
    const code = verifyCode.replace(/\s/g, "");
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the current six-digit authenticator code.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const challenge = await authRequest("factors/" + factorId + "/challenge", "POST", {});
      if (typeof challenge.id !== "string") throw new Error("Supabase Auth did not return a valid MFA challenge.");
      const result = await authRequest("factors/" + factorId + "/verify", "POST", {
        challenge_id: challenge.id,
        code,
      });
      const upgraded = asSession(result, session);
      const nextStatus = await loadAccountState(upgraded);
      if (nextStatus.current_aal !== "aal2") {
        throw new Error("The authenticator was verified, but the returned session did not reach AAL2. Refresh and try again.");
      }
      setVerifyCode("");
      setEnrollingFactorId("");
      setQrCode("");
      setManualSecret("");
      setMessage(nextStatus.is_owner
        ? "Authenticator verified. Studio owner access is now enabled for this session."
        : "Authenticator verified. An authorised administrator must still assign the owner role before studio operations can be accessed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not verify the authenticator code.");
    } finally {
      setBusy(false);
    }
  }

  async function removePendingFactor(factor: MfaFactor) {
    if (!session || busy || factor.status !== "unverified" || !window.confirm("Remove this unfinished authenticator setup? It will not remove a verified factor.")) return;
    setBusy(true);
    setError("");
    try {
      await authRequest("factors/" + factor.id, "DELETE");
      const next = await readFactors(session);
      setFactors(next);
      setMessage("Unfinished authenticator setup removed. You can now start a new setup.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove the unfinished setup.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (busy) return;
    setBusy(true);
    try {
      if (session) {
        await signOutWithBroker().catch(() => undefined);
      }
    } finally {
      setSession(null);
      setStatus(null);
      setFactors([]);
      setSelectedFactorId("");
      setEnrollingFactorId("");
      setQrCode("");
      setManualSecret("");
      setVerifyCode("");
      setBusy(false);
      setMessage("You have signed out.");
    }
  }

  if (!ready) return <div className="account-panel" aria-live="polite">Checking studio security status…</div>;

  const verifiedTotp = factors.filter((factor) => factor.factor_type === "totp" && factor.status === "verified");
  const pendingTotp = factors.filter((factor) => factor.factor_type === "totp" && factor.status === "unverified");
  const enrollmentVisible = Boolean(
    session && status && !status.access_granted && status.current_aal !== "aal2" && verifiedTotp.length === 0
  );
  const qrSource = qrCode ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(qrCode) : "";

  return <div className="account-shell">
    {!configured && <div className="account-notice" role="status">
      <strong>Studio authentication is not configured.</strong>
      <p>The GitHub Pages build needs the CBBS Supabase URL and public anon key. Never add a service-role key to this website.</p>
    </div>}

    {session && status ? <section className="account-panel mfa-panel">
      <div className="account-panel-heading">
        <div>
          <p className="eyebrow">Restricted studio access</p>
          <h2>Owner security</h2>
          <p>{session.user?.email}</p>
        </div>
        <button className="outline-button" type="button" onClick={() => void signOut()} disabled={busy}>Sign out</button>
      </div>

      <div className="mfa-status" role="status">
        <strong>{status.access_granted
          ? "Owner access verified"
          : status.is_owner
            ? "Additional verification required"
            : status.current_aal === "aal2"
              ? "Authenticator verified · Owner role not assigned"
              : "Authenticator setup required"}</strong>
        <p>Session assurance: {status.current_aal.toUpperCase()} · Required: {status.required_aal.toUpperCase()}</p>
        <p>{status.access_granted
          ? "The database has confirmed your owner session at AAL2. You can open the studio workspace."
          : status.is_owner
            ? "Your account has the owner role, but studio data and administrative actions remain blocked until you verify an authenticator factor."
            : status.current_aal === "aal2"
              ? "Your authenticator is verified. The account still needs the out-of-band owner role assignment by an authorised administrator."
              : "This signed-in account can complete authenticator setup before an administrator assigns the owner role. No studio data is available until both checks pass."}</p>
      </div>

      {!status.access_granted && status.current_aal !== "aal2" && verifiedTotp.length > 0 && <>
        <div className="account-form">
          <label className="field-label">Authenticator
            <select value={selectedFactorId} onChange={(event) => setSelectedFactorId(event.target.value)}>
              {verifiedTotp.map((factor) => <option key={factor.id} value={factor.id}>{factor.friendly_name || "Authenticator app"}</option>)}
            </select>
          </label>
          <label className="field-label">Six-digit code
            <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={verifyCode} onChange={(event) => setVerifyCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
          </label>
          <button className="button" type="button" onClick={() => void verifyFactor(selectedFactorId)} disabled={busy || !selectedFactorId || verifyCode.length !== 6}>
            {busy ? "Verifying…" : "Verify authenticator"}
          </button>
        </div>
      </>}

      {enrollmentVisible && !enrollingFactorId && <>
        <div className="account-form">
          <h3>Set up an authenticator app</h3>
          <p className="account-muted">Use an authenticator app that supports time-based one-time passwords (TOTP). The QR code and setup key will be displayed only for this setup session.</p>
          <button className="button" type="button" onClick={() => void startEnrollment()} disabled={busy || pendingTotp.length > 0}>
            {busy ? "Starting setup…" : "Set up authenticator app"}
          </button>
          {pendingTotp.length > 0 && <p className="account-muted">An unfinished setup already exists. Remove it below before starting another setup.</p>}
        </div>
      </>}

      {enrollingFactorId && <>
        <div className="mfa-setup">
          <h3>Connect your authenticator</h3>
          <p>Scan the QR code below. Alternatively, enter the setup key manually in your authenticator app.</p>
          {qrSource && <img className="mfa-qr" src={qrSource} alt="Authenticator setup QR code" />}
          <p className="mfa-secret-label">Manual setup key</p>
          <code className="mfa-secret">{manualSecret}</code>
          <label className="field-label">Current six-digit code
            <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={verifyCode} onChange={(event) => setVerifyCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
          </label>
          <button className="button" type="button" onClick={() => void verifyFactor(enrollingFactorId)} disabled={busy || verifyCode.length !== 6}>
            {busy ? "Verifying…" : "Verify and enable"}
          </button>
          <button className="outline-button" type="button" disabled={busy} onClick={() => { setEnrollingFactorId(""); setQrCode(""); setManualSecret(""); setVerifyCode(""); }}>
            Cancel setup
          </button>
          <p className="account-footnote">The setup key is visible only while this panel is open. Do not share it or capture it in a public screenshot.</p>
        </div>
      </>}

      {!status.access_granted && status.current_aal !== "aal2" && pendingTotp.length > 0 && !enrollingFactorId && <div className="account-form">
        <h3>Unfinished authenticator setup</h3>
        {pendingTotp.map((factor) => <div className="mfa-factor-row" key={factor.id}>
          <span>{factor.friendly_name || "Unverified authenticator"}</span>
          <button className="outline-button" type="button" onClick={() => void removePendingFactor(factor)} disabled={busy}>Remove unfinished setup</button>
        </div>)}
      </div>}

      {status.access_granted && <div className="inline-links">
        <Link className="button" href="/studio">Open studio workspace</Link>
        <button className="outline-button" type="button" onClick={() => void refreshAccountState()} disabled={busy}>Refresh security status</button>
      </div>}

      {status.access_granted && verifiedTotp.length === 0 && <p className="account-notice">This session currently has AAL2, but no verified TOTP factor is listed. Review the Supabase Auth factor configuration before signing out.</p>}
    </section> : <section className="account-panel">
      <p className="eyebrow">Restricted studio access</p>
      <h2>Owner sign in</h2>
      <p className="account-muted">Sign in with the CBBS owner account. If this account has not enrolled an authenticator, the portal will guide you through setup before studio access is granted.</p>
      <form className="account-form" onSubmit={signIn}>
        <label className="field-label">Account email
          <input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="field-label">Password
          <input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
        </label>
        <button className="button" type="submit" disabled={busy || !configured}>{busy ? "Verifying…" : "Sign in"}</button>
      </form>
    </section>}

    {message && <p className="account-message" role="status">{message}</p>}
    {error && <p className="account-error" role="alert">{error}</p>}
    <p className="account-footnote">Owner MFA is enforced by the database owner-access predicate. Hiding controls in this page is not the security boundary.</p>
  </div>;
}
