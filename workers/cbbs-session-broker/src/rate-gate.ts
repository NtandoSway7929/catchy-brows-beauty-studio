import { DurableObject } from "cloudflare:workers";
import type { BrokerEnv } from "./types";

interface RateGateRow {
  [key: string]: number;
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
 * One RateGate instance represents one HMAC-pseudonymised subject + action.
 * SQLite's single upsert atomically refills and consumes a token.
 */
export class RateGate extends DurableObject<BrokerEnv> {
  constructor(ctx: DurableObjectState, env: BrokerEnv) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS cbbs_rate_gate (" +
          "singleton INTEGER PRIMARY KEY CHECK (singleton = 1), " +
          "capacity REAL NOT NULL, " +
          "refill_interval_ms REAL NOT NULL, " +
          "tokens REAL NOT NULL, " +
          "updated_at INTEGER NOT NULL, " +
          "last_allowed INTEGER NOT NULL" +
        ")"
      );
    });
  }

  async consume(
    capacity: number,
    refillIntervalMs: number,
    now: number
  ): Promise<RateGateDecision> {
    if (
      !Number.isFinite(capacity) || capacity < 1 || capacity > 1000 ||
      !Number.isFinite(refillIntervalMs) || refillIntervalMs < 1 ||
      !Number.isSafeInteger(now) || now < 0
    ) {
      throw new Error("Invalid rate gate policy or timestamp.");
    }

    const row = this.ctx.storage.sql.exec<RateGateRow>(
      "INSERT INTO cbbs_rate_gate " +
        "(singleton, capacity, refill_interval_ms, tokens, updated_at, last_allowed) " +
        "VALUES (1, ?, ?, ? - 1, ?, 1) " +
        "ON CONFLICT(singleton) DO UPDATE SET " +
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
        "RETURNING last_allowed, tokens, capacity, refill_interval_ms",
      capacity,
      refillIntervalMs,
      capacity,
      now
    ).toArray()[0];

    if (!row) throw new Error("Rate gate did not return its persisted state.");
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
