export type BrowserAuthSession = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  expires_in?: number;
  user?: {
    id: string;
    email?: string;
    email_confirmed_at?: string | null;
  };
};

const OWNER_SESSION_KEY = "cbbs.owner.session.v1";
const CUSTOMER_SESSION_KEY = "cbbs.customer.session.v1";

function isBrowserAuthSession(value: unknown): value is BrowserAuthSession {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<BrowserAuthSession>;
  return typeof candidate.access_token === "string"
    && candidate.access_token.length > 0
    && typeof candidate.refresh_token === "string"
    && candidate.refresh_token.length > 0;
}

/**
 * Move a known legacy token pair into this tab's session storage, then
 * remove the persistent copy. If localStorage is unavailable, the current
 * tab's sessionStorage can still be read independently.
 */
function migrateLegacySession(key: string): void {
  const tabStorage = window.sessionStorage;
  try {
    const persistentStorage = window.localStorage;
    const legacy = persistentStorage.getItem(key);
    if (legacy === null) return;

    if (!tabStorage.getItem(key)) {
      try {
        const parsed: unknown = JSON.parse(legacy);
        if (isBrowserAuthSession(parsed)) tabStorage.setItem(key, legacy);
      } catch {
        // Invalid legacy state is discarded when the old key is removed.
      }
    }

    persistentStorage.removeItem(key);
  } catch {
    // A blocked localStorage API must not prevent reading tab-scoped state.
  }
}

function readSession<T extends BrowserAuthSession>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    migrateLegacySession(key);
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;

    const value: unknown = JSON.parse(raw);
    if (!isBrowserAuthSession(value)) {
      window.sessionStorage.removeItem(key);
      return null;
    }
    return value as T;
  } catch {
    return null;
  }
}

function writeSession(key: string, session: BrowserAuthSession | null): void {
  if (typeof window === "undefined") return;

  try {
    if (session) {
      if (!isBrowserAuthSession(session)) {
        throw new Error("The authentication session is incomplete.");
      }
      window.sessionStorage.setItem(key, JSON.stringify(session));
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    throw new Error("The browser could not store this session for the current tab. Enable site storage and sign in again.");
  }

  try {
    window.localStorage.removeItem(key);
  } catch {
    // The session remains tab-scoped; persistent cleanup is best-effort.
  }
}

function clearSession(key: string): void {
  if (typeof window === "undefined") return;
  try { window.sessionStorage.removeItem(key); } catch { /* Best-effort cleanup. */ }
  try { window.localStorage.removeItem(key); } catch { /* Best-effort legacy cleanup. */ }
}

export function readOwnerSession<T extends BrowserAuthSession = BrowserAuthSession>(): T | null {
  return readSession<T>(OWNER_SESSION_KEY);
}

export function saveOwnerSession(session: BrowserAuthSession | null): void {
  writeSession(OWNER_SESSION_KEY, session);
}

export function clearOwnerSession(): void {
  clearSession(OWNER_SESSION_KEY);
}

export function readCustomerSession<T extends BrowserAuthSession = BrowserAuthSession>(): T | null {
  return readSession<T>(CUSTOMER_SESSION_KEY);
}

export function saveCustomerSession(session: BrowserAuthSession | null): void {
  writeSession(CUSTOMER_SESSION_KEY, session);
}

export function clearCustomerSession(): void {
  clearSession(CUSTOMER_SESSION_KEY);
}
