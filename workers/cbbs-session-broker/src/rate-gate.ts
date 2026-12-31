import { DurableObject } from "cloudflare:workers";
import type { BrokerEnv } from "./types";

interface RateGateRow {
  [key: string]: string | number;
  bucket_key: string;
  last_allowed: number;
  tokens: number;
  capacity: number;
  refill_interval_ms: number;
}

export interface RateGateDecision {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

/**
 * A shard contains many HMAC-pseudonymised buckets.
 * All operations for a given bucket key resolve to this same shard.
 * SQLite's single upsert atomically refills and consumes a token.
 */
export class RateGate extends DurableObject<BrokerEnv> {
  private lastCleanupAt = 0;

  constructor(ctx: DurableObjectState, env: BrokerEnv) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS cbbs_rate_gate (" +
          "bucket_key TEXT PRIMARY KEY, " +
          "capacity REAL NOT NULL, " +
          "refill_interval_ms REAL NOT NULL, " +
          "tokens REAL NOT NULL, " +
          "updated_at INTEGER NOT NULL, " +
          "last_allowed INTEGER NOT NULL" +
        ")"
      );
      ctx.storage.sql.exec(
        "CREATE INDEX IF NOT EXISTS cbbs_rate_gate_updated_at " +
        "ON cbbs_rate_gate(updated_at)"
      );
    });
  }

  async consume(
    bucketKey: string,
    capacity: number,
    refillIntervalMs: number,
    now: number
  ): Promise<RateGateDecision> {
    if (
      typeof bucketKey !== "string" || bucketKey.length < 1 || bucketKey.length > 128 ||
      !Number.isFinite(capacity) || capacity < 1 || capacity > 1000 ||
      !Number.isFinite(refillIntervalMs) || refillIntervalMs < 1 ||
      !Number.isSafeInteger(now) || now < 0
    ) {
      throw new Error("Invalid rate gate key, policy or timestamp.");
    }

    const row = this.ctx.storage.sql.exec<RateGateRow>(
      "INSERT INTO cbbs_rate_gate " +
        "(bucket_key, capacity, refill_interval_ms, tokens, updated_at, last_allowed) " +
        "VALUES (?, ?, ?, ? - 1, ?, 1) " +
        "ON CONFLICT(bucket_key) DO UPDATE SET " +
        "tokens = CASE " +
          "WHEN MIN(cbbs_rate_gate.capacity, " +
            "cbbs_rate_gate.tokens + " +
            "MAX(0, excluded.updated_at - cbbs_rate_gate.updated_at) / cbbs_rate_gate.refill_interval_ms) >= 1 " +
          "THEN MIN(cbbs_rate_gate.capacity, " +
            "cbbs_rate_gate.tokens + " +
            "MAX(0, excluded.updated_at - cbbs_rate_gate.updated_at) / cbbs_rate_gate.refill_interval_ms) - 1 " +
          "ELSE MIN(cbbs_rate_gate.capacity, " +
            "cbbs_rate_gate.tokens + " +
            "MAX(0, excluded.updated_at - cbbs_rate_gate.updated_at) / cbbs_rate_gate.refill_interval_ms) " +
        "END, " +
        "last_allowed = CASE " +
          "WHEN MIN(cbbs_rate_gate.capacity, " +
            "cbbs_rate_gate.tokens + " +
            "MAX(0, excluded.updated_at - cbbs_rate_gate.updated_at) / cbbs_rate_gate.refill_interval_ms) >= 1 " +
          "THEN 1 ELSE 0 END, " +
        "updated_at = MAX(cbbs_rate_gate.updated_at, excluded.updated_at) " +
        "RETURNING bucket_key, last_allowed, tokens, capacity, refill_interval_ms",
      bucketKey,
      capacity,
      refillIntervalMs,
      capacity,
      now
    ).toArray()[0];

    if (!row) throw new Error("Rate gate did not return its persisted state.");

    // A fully refilled token bucket can be deleted without changing its future
    // behavior. Sweep once a minute per shard; the indexed predicate keeps this
    // bounded as random email addresses/IPs rotate through the login endpoint.
    if (now - this.lastCleanupAt >= 60_000) {
      this.ctx.storage.sql.exec(
        "DELETE FROM cbbs_rate_gate " +
        "WHERE updated_at < ? - (capacity * refill_interval_ms)",
        now
      );
      this.lastCleanupAt = now;
    }

    const allowed = row.last_allowed === 1;
    const retryAfterMs = allowed
      ? 0
      : Math.max(1, Math.ceil((1 - row.tokens) * row.refill_interval_ms));

    return {
      allowed,
      remaining: Math.max(0, Math.floor(row.tokens)),
      retryAfterMs
    };
  }
}
