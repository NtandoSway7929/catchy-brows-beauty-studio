import { DurableObject } from "cloudflare:workers";
import type { BrokerEnv, ProviderSession, SessionLookup } from "./types";

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const ABSOLUTE_TIMEOUT_MS = 12 * 60 * 60 * 1000;
const REFRESH_LEASE_MS = 15 * 1000;

interface SessionRow {
  [key: string]: string | number;
  nonce: string;
  ciphertext: string;
  last_seen_at: number;
  expires_at: number;
  refresh_lock_until: number;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(value: string): Uint8Array {
  const normalised = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalised + "=".repeat((4 - (normalised.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export class SessionVault extends DurableObject<BrokerEnv> {
  constructor(ctx: DurableObjectState, env: BrokerEnv) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS cbbs_sessions (" +
          "singleton INTEGER PRIMARY KEY CHECK (singleton = 1), " +
          "nonce TEXT NOT NULL, " +
          "ciphertext TEXT NOT NULL, " +
          "created_at INTEGER NOT NULL, " +
          "last_seen_at INTEGER NOT NULL, " +
          "expires_at INTEGER NOT NULL, " +
          "refresh_lock_until INTEGER NOT NULL DEFAULT 0" +
        ")"
      );
    });
  }

  async createSession(session: ProviderSession, now: number): Promise<void> {
    const encrypted = await this.encrypt(session);
    const expiresAt = now + ABSOLUTE_TIMEOUT_MS;
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO cbbs_sessions " +
        "(singleton, nonce, ciphertext, created_at, last_seen_at, expires_at, refresh_lock_until) " +
        "VALUES (1, ?, ?, ?, ?, ?, 0)",
      encrypted.nonce,
      encrypted.ciphertext,
      now,
      now,
      expiresAt
    );
    try {
      await this.ctx.storage.setAlarm(Math.min(now + IDLE_TIMEOUT_MS, expiresAt));
    } catch (error) {
      this.ctx.storage.sql.exec("DELETE FROM cbbs_sessions WHERE singleton = 1");
      try {
        await this.ctx.storage.deleteAlarm();
      } catch {
        // Preserve the original scheduling error; no session may remain without cleanup.
      }
      throw error;
    }
  }

  async readSession(now: number): Promise<SessionLookup> {
    const rows = this.ctx.storage.sql.exec<SessionRow>(
      "SELECT nonce, ciphertext, last_seen_at, expires_at, refresh_lock_until " +
        "FROM cbbs_sessions WHERE singleton = 1"
    ).toArray();
    const row = rows[0];
    if (!row) return { status: "missing" };

    if (row.expires_at <= now || row.last_seen_at + IDLE_TIMEOUT_MS <= now) {
      await this.clearRow();
      return { status: "missing" };
    }

    let session: ProviderSession;
    try {
      session = await this.decrypt(row.nonce, row.ciphertext);
    } catch {
      await this.clearRow();
      return { status: "missing" };
    }

    // Update only if the row still exists. The RETURNING clause closes the
    // logout race between the post-decrypt presence check and the activity write.
    const touched = this.ctx.storage.sql.exec<{ singleton: number }>(
      "UPDATE cbbs_sessions SET last_seen_at = ? WHERE singleton = 1 RETURNING singleton",
      now
    ).toArray();
    if (touched.length !== 1) return { status: "missing" };

    // Do not rewrite the Durable Object alarm on every request. The existing
    // alarm wakes at the previous idle deadline, then rechecks last_seen_at
    // and reschedules itself if the user has remained active.
    if (session.expiresAt > now + 60 * 1000) {
      return { status: "ready", session };
    }

    const claimed = this.ctx.storage.sql.exec<{ singleton: number }>(
      "UPDATE cbbs_sessions SET refresh_lock_until = ? " +
        "WHERE singleton = 1 AND refresh_lock_until <= ? RETURNING singleton",
      now + REFRESH_LEASE_MS,
      now
    ).toArray().length === 1;

    return claimed ? { status: "refresh", session } : { status: "refreshing" };
  }

  async finishRefresh(session: ProviderSession, now: number): Promise<boolean> {
    const encrypted = await this.encrypt(session);
    const updated = this.ctx.storage.sql.exec<{ singleton: number }>(
      "UPDATE cbbs_sessions SET nonce = ?, ciphertext = ?, last_seen_at = ?, " +
        "refresh_lock_until = 0 WHERE singleton = 1 RETURNING singleton",
      encrypted.nonce,
      encrypted.ciphertext,
      now
    ).toArray();
    return updated.length === 1;
  }

  async releaseRefresh(): Promise<void> {
    this.ctx.storage.sql.exec(
      "UPDATE cbbs_sessions SET refresh_lock_until = 0 WHERE singleton = 1"
    );
  }

  async deleteSession(): Promise<ProviderSession | null> {
    const rows = this.ctx.storage.sql.exec<Pick<SessionRow, "nonce" | "ciphertext">>(
      "SELECT nonce, ciphertext FROM cbbs_sessions WHERE singleton = 1"
    ).toArray();
    await this.clearRow();

    const row = rows[0];
    if (!row) return null;
    try {
      return await this.decrypt(row.nonce, row.ciphertext);
    } catch {
      return null;
    }
  }

  private async clearRow(): Promise<void> {
    this.ctx.storage.sql.exec("DELETE FROM cbbs_sessions WHERE singleton = 1");
    await this.ctx.storage.deleteAlarm();
  }

  /**
   * Remove idle/absolutely expired sessions even if the browser never returns.
   * Alarms may be delivered more than once or after their scheduled time, so
   * re-read the row and make the operation idempotent.
   */
  async alarm(): Promise<void> {
    const row = this.ctx.storage.sql.exec<SessionRow>(
      "SELECT nonce, ciphertext, last_seen_at, expires_at, refresh_lock_until " +
        "FROM cbbs_sessions WHERE singleton = 1"
    ).toArray()[0];

    if (!row) {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const now = Date.now();
    const nextExpiry = Math.min(row.last_seen_at + IDLE_TIMEOUT_MS, row.expires_at);
    if (nextExpiry <= now) {
      await this.clearRow();
      return;
    }

    // An alarm can run after a recent session read moved the idle deadline.
    await this.ctx.storage.setAlarm(nextExpiry);
  }

  private async cryptoKey(): Promise<CryptoKey> {
    const raw = decodeBase64Url(this.env.SESSION_ENCRYPTION_KEY);
    if (raw.byteLength !== 32) {
      throw new Error("Session encryption key must decode to exactly 32 bytes.");
    }
    return crypto.subtle.importKey("raw", toArrayBuffer(raw), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  }

  private associatedData(): Uint8Array {
    return new TextEncoder().encode("cbbs-session-v1:" + this.ctx.id.toString());
  }

  private async encrypt(session: ProviderSession): Promise<{ nonce: string; ciphertext: string }> {
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const key = await this.cryptoKey();
    const plaintext = new TextEncoder().encode(JSON.stringify(session));
    const ciphertext = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: toArrayBuffer(nonce),
        additionalData: toArrayBuffer(this.associatedData())
      },
      key,
      toArrayBuffer(plaintext)
    );
    return {
      nonce: encodeBase64Url(nonce),
      ciphertext: encodeBase64Url(new Uint8Array(ciphertext))
    };
  }

  private async decrypt(nonceValue: string, ciphertextValue: string): Promise<ProviderSession> {
    const key = await this.cryptoKey();
    const plaintext = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: toArrayBuffer(decodeBase64Url(nonceValue)),
        additionalData: toArrayBuffer(this.associatedData())
      },
      key,
      toArrayBuffer(decodeBase64Url(ciphertextValue))
    );
    const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as Partial<ProviderSession>;
    if (
      typeof parsed.accessToken !== "string" ||
      typeof parsed.refreshToken !== "string" ||
      typeof parsed.expiresAt !== "number" ||
      !parsed.user ||
      typeof parsed.user.id !== "string"
    ) {
      throw new Error("Stored session payload is invalid.");
    }
    return parsed as ProviderSession;
  }
}
