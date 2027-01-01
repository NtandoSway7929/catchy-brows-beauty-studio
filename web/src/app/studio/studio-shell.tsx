"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { clearOwnerSession } from "@/lib/browser-session";
import { signOutWithBroker } from "@/lib/cbbs-api";
import { STUDIO_WORKSPACE_GROUPS } from "./studio-overview-model";

function normalisePath(pathname: string) {
  return pathname.replace(/\\/+$/, "") || "/";
}

export function StudioShell({ children }: { children: React.ReactNode }) {
  const pathname = normalisePath(usePathname() || "/studio");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [mobileOpen]);

  const activeWorkspace = STUDIO_WORKSPACE_GROUPS
    .flatMap((group) => group.links)
    .find((item) => item.href === pathname);

  const pageTitle = pathname === "/studio"
    ? "Overview"
    : activeWorkspace?.label ?? "Studio workspace";

  const isSecurityPage = pathname === "/studio/security";

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError("");
    try {
      await signOutWithBroker();
      clearOwnerSession();
      window.location.assign("/studio/security/");
    } catch (cause) {
      setSignOutError(
        cause instanceof Error
          ? cause.message
          : "The secure session could not be ended. Please try again.",
      );
      setSigningOut(false);
    }
  }

  return (
    <div className="studio-admin-shell">
      {mobileOpen && (
        <button
          className="studio-admin-backdrop"
          type="button"
          aria-label="Close studio navigation"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        className="studio-admin-sidebar"
        data-open={mobileOpen ? "true" : "false"}
        aria-label="Studio navigation"
      >
        <Link className="studio-admin-brand" href="/studio" aria-label="CBBS studio overview">
          <Image src="/cbbs-symbol.png" alt="" width={42} height={42} priority />
          <span>
            <strong>Catchy Brows</strong>
            <small>OWNER PORTAL</small>
          </span>
        </Link>

        <nav id="studio-admin-navigation" className="studio-admin-nav" aria-label="Studio workspaces">
          <Link
            className="studio-admin-nav-overview"
            href="/studio"
            aria-current={pathname === "/studio" ? "page" : undefined}
          >
            Overview
          </Link>

          {STUDIO_WORKSPACE_GROUPS.map((group) => (
            <section className="studio-admin-nav-group" key={group.id}>
              <h2>{group.title}</h2>
              <ul>
                {group.links.map((item) => {
                  const active = pathname === item.href;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        title={item.description}
                      >
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </nav>

        <div className="studio-admin-sidebar-footer">
          <a
            href="https://catchybrowsbeautystudio.co.za/"
            target="_blank"
            rel="noopener noreferrer"
          >
            View public website
          </a>
          {!isSecurityPage && (
            <button type="button" onClick={signOut} disabled={signingOut}>
              {signingOut ? "Signing out…" : "Sign out"}
            </button>
          )}
        </div>
      </aside>

      <div className="studio-admin-main">
        <header className="studio-admin-topbar">
          <button
            className="studio-admin-mobile-toggle"
            type="button"
            aria-expanded={mobileOpen}
            aria-controls="studio-admin-navigation"
            onClick={() => setMobileOpen((open) => !open)}
          >
            {mobileOpen ? "Close menu" : "Menu"}
          </button>
          <div className="studio-admin-page-title">
            <span>CBBS / OWNER WORKSPACE</span>
            <strong>{pageTitle}</strong>
          </div>
          <span className="studio-admin-topbar-mark">Studio operations</span>
        </header>

        <div className="studio-admin-content" id="studio-main">
          {signOutError && <p className="account-error" role="alert">{signOutError}</p>}
          {children}
        </div>
      </div>
    </div>
  );
}
