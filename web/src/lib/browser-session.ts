/**
 * Legacy browser-token storage retirement.
 *
 * Supabase access/refresh tokens are now held only by the first-party
 * session broker. These compatibility exports intentionally never read or
 * persist a session. They clear the two historically used token keys so a
 * migrated browser cannot keep reusing stale JavaScript-readable credentials.
 */

const OWNER_SESSION_KEY = "cbbs.owner.session.v1";
const CUSTOMER_SESSION_KEY = "cbbs.customer.session.v1";

function clearKey(key: string): void {
  if (typeof window === "undefined") return;
  try { window.sessionStorage.removeItem(key); } catch { /* Best effort. */ }
  try { window.localStorage.removeItem(key); } catch { /* Best effort. */ }
}

export function clearOwnerSession(): void {
  clearKey(OWNER_SESSION_KEY);
}

export function clearCustomerSession(): void {
  clearKey(CUSTOMER_SESSION_KEY);
}

/** @deprecated Sessions are now held by the HttpOnly first-party broker cookie. */
export function readOwnerSession<T = never>(): T | null {
  clearOwnerSession();
  return null;
}

/** @deprecated Browser code must never persist Supabase tokens. */
export function saveOwnerSession(_session: unknown): void {
  clearOwnerSession();
}

/** @deprecated Sessions are now held by the HttpOnly first-party broker cookie. */
export function readCustomerSession<T = never>(): T | null {
  clearCustomerSession();
  return null;
}

/** @deprecated Browser code must never persist Supabase tokens. */
export function saveCustomerSession(_session: unknown): void {
  clearCustomerSession();
}
