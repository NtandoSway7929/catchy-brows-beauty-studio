"use client";

import { getBrokerSession, getOwnerMfaStatus, type OwnerMfaStatus } from "@/lib/cbbs-api";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ReactNode, useEffect, useState } from "react";

const ADMIN_HOST = "admin.catchybrowsbeautystudio.co.za";
const PUBLIC_HOSTS = new Set([
  "catchybrowsbeautystudio.co.za",
  "www.catchybrowsbeautystudio.co.za",
]);

type GateState =
  | { phase: "checking"; path: string }
  | { phase: "allowed"; path: string }
  | { phase: "sign-in"; path: string }
  | { phase: "blocked"; path: string; status: OwnerMfaStatus }
  | { phase: "unavailable"; path: string; message: string };

function normalisePath(path: string) {
  return path.replace(/\/+$/, "") || "/";
}

export function StudioAuthGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const path = normalisePath(pathname);
  const securityPath = path === "/studio/security";
  const [state, setState] = useState<GateState>({ phase: "checking", path: "" });

  useEffect(() => {
    let active = true;
    (async () => {
      if (!active) return;

      // Keep the public apex dedicated to customers. Any direct /studio route
      // is moved to the first-party admin hostname before owner auth begins.
      const hostname = window.location.hostname.toLowerCase();
      if (PUBLIC_HOSTS.has(hostname)) {
        const adminUrl = new URL(window.location.href);
        adminUrl.protocol = "https:";
        adminUrl.hostname = ADMIN_HOST;
        adminUrl.port = "";
        window.location.replace(adminUrl.toString());
        return;
      }

      if (securityPath) return;
      setState({ phase: "checking", path });

      try {
        const session = await getBrokerSession();
        if (!active) return;
        if (!session) {
          setState({ phase: "sign-in", path });
          return;
        }

        const status = await getOwnerMfaStatus();
        if (!active) return;
        if (status.is_owner && status.access_granted && status.current_aal === "aal2") {
          setState({ phase: "allowed", path });
        } else {
          setState({ phase: "blocked", path, status });
        }
      } catch (cause) {
        if (!active) return;
        setState({
          phase: "unavailable",
          path,
          message: cause instanceof Error
            ? cause.message
            : "Studio access could not be verified. Administrative workspaces remain blocked.",
        });
      }
    })();

    return () => { active = false; };
  }, [path, securityPath]);

  if (securityPath) return <>{children}</>;

  if (state.path !== path || state.phase === "checking") {
    return <div className="account-shell"><section className="account-panel" role="status">Verifying studio owner access…</section></div>;
  }

  if (state.phase === "allowed") return <>{children}</>;

  if (state.phase === "sign-in") {
    return <div className="account-shell">
      <section className="account-panel">
        <p className="eyebrow">Restricted studio access</p>
        <h2>Owner sign-in required</h2>
        <p className="account-muted">Sign in through Studio security and complete authenticator verification before opening appointment, customer, calendar, training or notification workspaces.</p>
        <div className="inline-links">
          <Link className="button" href="/studio/security">Open Studio security</Link>
        </div>
      </section>
    </div>;
  }

  if (state.phase === "blocked") {
    const { status } = state;
    const title = !status.is_owner
      ? "Owner role not assigned"
      : status.current_aal === "aal2"
        ? "Owner access could not be confirmed"
        : "Authenticator verification required";
    const description = !status.is_owner
      ? "This account does not currently have the studio owner role. An authorised administrator must assign it separately; signing in or enrolling an authenticator does not grant owner privileges."
      : "Your password sign-in is not enough to open studio operations. Verify your authenticator in Studio security first. The database will continue blocking owner data until the session reaches AAL2.";
    return <div className="account-shell">
      <section className="account-panel">
        <p className="eyebrow">Restricted studio access</p>
        <h2>{title}</h2>
        <p className="account-muted">{description}</p>
        <p className="account-footnote">Current session: {status.current_aal.toUpperCase()} · Required: {status.required_aal.toUpperCase()}</p>
        <div className="inline-links">
          <Link className="button" href="/studio/security">Continue to Studio security</Link>
          <Link className="outline-button" href="/">Return to website</Link>
        </div>
      </section>
    </div>;
  }

  return <div className="account-shell">
    <section className="account-panel" role="alert">
      <p className="eyebrow">Restricted studio access</p>
      <h2>Access check unavailable</h2>
      <p className="account-muted">{state.message}</p>
      <p className="account-footnote">No administrative workspace content was loaded. The access check must succeed before the studio can be used.</p>
      <div className="inline-links">
        <Link className="button" href="/studio/security">Open Studio security</Link>
        <Link className="outline-button" href="/">Return to website</Link>
      </div>
    </section>
  </div>;
}
