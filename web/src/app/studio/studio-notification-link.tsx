"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Session = { access_token: string; refresh_token: string; expires_at?: number };

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") ?? "";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const storageKey = "cbbs.owner.session.v1";
const configured = Boolean(supabaseUrl && anonKey);

function readSession(): Session | null {
  try {
    const value = localStorage.getItem(storageKey);
    return value ? JSON.parse(value) as Session : null;
  } catch { return null; }
}
function saveSession(session: Session | null) {
  if (session) localStorage.setItem(storageKey, JSON.stringify(session));
  else localStorage.removeItem(storageKey);
}
async function refreshSession(session: Session): Promise<Session | null> {
  if (!session.refresh_token) { saveSession(null); return null; }
  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: anonKey },
      body: JSON.stringify({ refresh_token: session.refresh_token }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token || !data.refresh_token) { saveSession(null); return null; }
    const next = { ...data, expires_at: Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600) } as Session;
    saveSession(next);
    return next;
  } catch { return null; }
}
async function currentSession(): Promise<Session | null> {
  const saved = readSession();
  if (!saved) return null;
  if (saved.expires_at && saved.expires_at * 1000 > Date.now() + 60_000) return saved;
  return refreshSession(saved);
}
async function requestUnreadCount(session: Session): Promise<Response> {
  return fetch(`${supabaseUrl}/rest/v1/rpc/cbbs_owner_unread_notification_count`, {
    method: "POST",
    headers: { apikey: anonKey, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: "{}",
  });
}
async function loadUnreadCount(session: Session): Promise<number> {
  let response = await requestUnreadCount(session);
  if (response.status === 401 && session.refresh_token) {
    const refreshed = await refreshSession(session);
    if (refreshed) response = await requestUnreadCount(refreshed);
  }
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error("Unread notification count is unavailable.");
  const count = typeof data === "number" ? data : Number(data);
  if (!Number.isSafeInteger(count) || count < 0) throw new Error("Unread notification count response was invalid.");
  return count;
}

export function StudioNotificationLink() {
  const [unreadCount, setUnreadCount] = useState<number | null>(null);

  useEffect(() => {
    if (!configured) return;
    let active = true;
    const refreshCount = async () => {
      const session = await currentSession();
      if (!active) return;
      if (!session) { setUnreadCount(null); return; }
      try {
        const count = await loadUnreadCount(session);
        if (active) setUnreadCount(count);
      } catch { if (active) setUnreadCount(null); }
    };
    void refreshCount();
    const interval = window.setInterval(() => { void refreshCount(); }, 60_000);
    const onFocus = () => { void refreshCount(); };
    const onVisibilityChange = () => { if (document.visibilityState === "visible") void refreshCount(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  const label = unreadCount && unreadCount > 0 ? `Notification inbox, ${unreadCount} unread` : "Notification inbox";
  return <Link className="outline-button studio-notification-link" href="/studio/notifications" aria-label={label}>
    <span>Notification inbox</span>
    {unreadCount !== null && unreadCount > 0 &&
      <span className="studio-notification-count" aria-hidden="true">{unreadCount > 99 ? "99+" : unreadCount}</span>}
  </Link>;
}
