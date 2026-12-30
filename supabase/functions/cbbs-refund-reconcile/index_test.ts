import { createHandler, type RpcName } from "./handler.ts";

function assertEquals(actual: unknown, expected: unknown, label = "") {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Assertion failed ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const REFUND_ID = "77777777-7777-4777-8777-777777777777";
const OWNER_ID = "92000000-0000-4000-8000-000000000001";

const SAMPLE_YOCO_REFUND = {
  refund_id: REFUND_ID,
  payment_transaction_id: "88888888-8888-4888-8888-888888888888",
  provider_name: "yoco",
  provider_refund_reference: "rf_yoco_pending_1",
  original_payment_reference: "ch_yoco_1000",
  original_payment_amount: 1000,
  cumulative_succeeded_refunds: 200,
  refund_amount: 300,
  currency: "ZAR",
  status: "pending_reconciliation",
};

Deno.test("cbbs-refund-reconcile rejects non-owner or non-AAL2 callers", async () => {
  let rpcCalled = false;
  const handler = createHandler({
    env: () => "",
    verifyOwnerAal2: () => Promise.resolve({ ok: false, status: 403, code: "owner_aal2_required" }),
    rpc: () => {
      rpcCalled = true;
      return Promise.resolve({ data: null, error: null });
    },
  });

  const res = await handler(new Request("https://example.invalid/reconcile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refundId: REFUND_ID }),
  }));
  assertEquals(res.status, 403, "non-AAL2 rejected");
  assertEquals(rpcCalled, false, "no DB call before AAL2 check");
});

Deno.test("cbbs-refund-reconcile preserves refund as unresolved when Yoco credentials are unavailable", async () => {
  const applyCalls: Array<Record<string, unknown>> = [];
  const handler = createHandler({
    env: () => "",
    verifyOwnerAal2: () => Promise.resolve({ ok: true, userId: OWNER_ID }),
    rpc: (name: RpcName, args) => {
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({ data: SAMPLE_YOCO_REFUND, error: null });
      }
      applyCalls.push(args);
      return Promise.resolve({ data: { refund_status: "unresolved" }, error: null });
    },
  });

  const res = await handler(new Request("https://example.invalid/reconcile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refundId: REFUND_ID }),
  }));
  assertEquals(res.status, 503, "missing credentials returns 503");
  const body = await res.json();
  assertEquals(body.status, "unresolved", "never fabricates success");
  assertEquals(applyCalls[0].p_provider_outcome, "unresolved");
});

Deno.test("cbbs-refund-reconcile resolves succeeded, failed, and rejected Yoco outcomes using provider API evidence", async () => {
  const envMap = { CBBS_YOCO_SECRET_KEY: "sk_test_cbbs_dummy_reconcile" };

  // 1. Provider confirms succeeded refund with matching amount (30000 cents) and remaining refundable (50000 cents)
  let lastOutcome = "";
  const okHandler = createHandler({
    env: (k) => (envMap as Record<string, string>)[k] ?? "",
    verifyOwnerAal2: () => Promise.resolve({ ok: true, userId: OWNER_ID }),
    rpc: (name, args) => {
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({ data: SAMPLE_YOCO_REFUND, error: null });
      }
      lastOutcome = String(args.p_provider_outcome);
      return Promise.resolve({ data: { refund_status: "succeeded", retained_amount: 500 }, error: null });
    },
    fetcher: () => Promise.resolve(new Response(JSON.stringify({
      id: "ch_yoco_1000",
      currency: "ZAR",
      refundableAmount: 50000,
      refunds: [{ id: "rf_yoco_pending_1", status: "succeeded", amount: 30000, completedAt: "2026-12-31T00:00:00Z" }],
    }), { status: 200 })),
  });
  const res1 = await okHandler(new Request("https://example.invalid/reconcile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refundId: REFUND_ID }),
  }));
  assertEquals(res1.status, 200, "verified succeeded");
  assertEquals(lastOutcome, "verified_succeeded");

  // 2. Provider confirms failed refund
  const failHandler = createHandler({
    env: (k) => (envMap as Record<string, string>)[k] ?? "",
    verifyOwnerAal2: () => Promise.resolve({ ok: true, userId: OWNER_ID }),
    rpc: (name, args) => {
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({ data: SAMPLE_YOCO_REFUND, error: null });
      }
      lastOutcome = String(args.p_provider_outcome);
      return Promise.resolve({ data: { refund_status: "failed", retained_amount: 800 }, error: null });
    },
    fetcher: () => Promise.resolve(new Response(JSON.stringify({
      id: "ch_yoco_1000",
      currency: "ZAR",
      refundableAmount: 80000,
      refunds: [{ id: "rf_yoco_pending_1", status: "failed", amount: 30000 }],
    }), { status: 200 })),
  });
  const res2 = await failHandler(new Request("https://example.invalid/reconcile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refundId: REFUND_ID }),
  }));
  assertEquals(res2.status, 200, "verified failed");
  assertEquals(lastOutcome, "verified_failed");

  // 3. Provider reports conflicting refundable balance -> rejected
  const rejectHandler = createHandler({
    env: (k) => (envMap as Record<string, string>)[k] ?? "",
    verifyOwnerAal2: () => Promise.resolve({ ok: true, userId: OWNER_ID }),
    rpc: (name, args) => {
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({ data: SAMPLE_YOCO_REFUND, error: null });
      }
      lastOutcome = String(args.p_provider_outcome);
      return Promise.resolve({ data: { refund_status: "rejected" }, error: null });
    },
    fetcher: () => Promise.resolve(new Response(JSON.stringify({
      id: "ch_yoco_1000",
      currency: "ZAR",
      refundableAmount: 99900,
      refunds: [{ id: "rf_yoco_pending_1", status: "succeeded", amount: 30000 }],
    }), { status: 200 })),
  });
  const res3 = await rejectHandler(new Request("https://example.invalid/reconcile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refundId: REFUND_ID }),
  }));
  assertEquals(res3.status, 422, "balance mismatch rejected");
  assertEquals(lastOutcome, "rejected");
});
