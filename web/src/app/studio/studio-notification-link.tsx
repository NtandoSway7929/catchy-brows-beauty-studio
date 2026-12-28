"use client";

import { getBrokerSession, ownerRpc } from "@/lib/cbbs-api";
import Link from "next/link";
import { useEffect, useState } from "react";

async function loadUnreadCount(): Promise<number | null> {
  const session = await getBrokerSession();
  if (!session) return null;
  const value = await ownerRpc<number>("cbbs_owner_unread_notification_count", {});
  const count = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error("Unread notification count response was invalid.");
  }
  return count;
}

export function StudioNotificationLink() {
  const [unreadCount, setUnreadCount] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    const refreshCount = async () => {
      try {
        const count = await loadUnreadCount();
        if (active) setUnreadCount(count);
      } catch {
        if (active) setUnreadCount(null);
      }
    };
    void refreshCount();
    const interval = window.setInterval(() => { void refreshCount(); }, 60_000);
    const onFocus = () => { void refreshCount(); };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refreshCount();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  const label = unreadCount && unreadCount > 0
    ? `Notification inbox, ${unreadCount} unread`
    : "Notification inbox";
  return <Link className="outline-button studio-notification-link" href="/studio/notifications" aria-label={label}>
    <span>Notification inbox</span>
    {unreadCount !== null && unreadCount > 0 &&
      <span className="studio-notification-count" aria-hidden="true">{unreadCount > 99 ? "99+" : unreadCount}</span>}
  </Link>;
}
