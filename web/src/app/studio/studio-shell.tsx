"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { clearOwnerSession } from "@/lib/browser-session";
import { signOutWithBroker } from "@/lib/cbbs-api";
import { STUDIO_WORKSPACE_GROUPS } from "./studio-overview-model";

function normalisePath(pathname: string) {
  return pathname.replace(/\/+$/, "") || "/";
}

export function StudioShell({ children }: { children: React.ReactNode }) {
  const pathname = normalisePath(usePathname() || "/studio");
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");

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
      router.push("/studio/security/");
    } catch (cause) {
      setSignOutError(
        cause instanceof Error
          ? cause.message
          : "Could not sign out right now. Please try again.",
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
        <div className="studio-admin-sidebar-top">
          <Link
            className="studio-admin-brand"
            href="/studio"
            aria-label="Catchy Brows Beauty Studio overview"
            onClick={() => setMobileOpen(false)}
          >
            <Image src="/cbbs-symbol.png" alt="" width={38} height={38} priority />
            <span>
              <strong>Catchy Brows</strong>
              <small>Studio owner</small>
            </span>
          </Link>
          <button
            className="studio-admin-mobile-close"
            type="button"
            aria-label="Close menu"
            onClick={() => setMobileOpen(false)}
          >
            Close
          </button>
        </div>

        <nav id="studio-admin-navigation" className="studio-admin-nav" aria-label="Studio workspaces">
          <Link
            className="studio-admin-nav-overview"
            href="/studio"
            aria-current={pathname === "/studio" ? "page" : undefined}
            onClick={() => setMobileOpen(false)}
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
                        onClick={() => setMobileOpen(false)}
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
            <strong>{pageTitle}</strong>
            {activeWorkspace?.description && (
              <span>{activeWorkspace.description}</span>
            )}
          </div>
          <div className="studio-admin-topbar-actions">
            {pathname !== "/studio" && (
              <Link className="studio-admin-topbar-link" href="/studio">
                Back to overview
              </Link>
            )}
            <Link className="studio-admin-topbar-link" href="/studio/notifications">
              Notifications
            </Link>
          </div>
        </header>

        <div className="studio-admin-content" id="studio-main">
          {signOutError && (
            <p className="account-error" role="alert">
              {signOutError}
            </p>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}
