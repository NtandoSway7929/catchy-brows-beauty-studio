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
  reported_refundable_amount: 999,
};

// Documented Yoco Get Checkout response shape (no refunds[] or refundableAmount).
const DOCUMENTED_CHECKOUT_RESPONSE = {
  id: "ch_yoco_1000",
  status: "completed",
  amount: 100000,
  currency: "ZAR",
  paymentId: "pay_yoco_1000",
  metadata: { cbbs_attempt_reference: "cbbs-yoco-attempt-1" },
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

Deno.test("documented Get Checkout response without refunds[]/refundableAmount and missing Refunds JWT keeps refund unresolved (never rejected)", async () => {
  const applyCalls: Array<Record<string, unknown>> = [];
  const handler = createHandler({
    env: (name) => name === "CBBS_YOCO_SECRET_KEY" ? "sk_test_checkout_key_only" : "",
    verifyOwnerAal2: () => Promise.resolve({ ok: true, userId: OWNER_ID }),
    rpc: (name: RpcName, args) => {
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({ data: SAMPLE_YOCO_REFUND, error: null });
      }
      applyCalls.push(args);
      return Promise.resolve({ data: { refund_status: "unresolved" }, error: null });
    },
    fetcher: (input) => {
      assertEquals(String(input), "https://payments.yoco.com/api/checkouts/ch_yoco_1000");
      return Promise.resolve(new Response(JSON.stringify(DOCUMENTED_CHECKOUT_RESPONSE), { status: 200 }));
    },
  });

  const res = await handler(new Request("https://example.invalid/reconcile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refundId: REFUND_ID }),
  }));
  assertEquals(res.status, 503, "missing Refunds JWT returns 503");
  const body = await res.json();
  assertEquals(body.status, "unresolved", "must remain unresolved, never rejected");
  assertEquals(applyCalls[0].p_provider_outcome, "unresolved", "hold preserved");
});

Deno.test("404 or missing refund from Yoco Refunds API keeps refund unresolved and preserves hold", async () => {
  const applyCalls: Array<Record<string, unknown>> = [];
  const envMap: Record<string, string> = {
    CBBS_YOCO_SECRET_KEY: "sk_test_checkout_key",
    CBBS_YOCO_REFUNDS_JWT: "eyJ_test_business_orders_read_jwt",
  };
  const handler = createHandler({
    env: (k) => envMap[k] ?? "",
    verifyOwnerAal2: () => Promise.resolve({ ok: true, userId: OWNER_ID }),
    rpc: (name: RpcName, args) => {
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({ data: SAMPLE_YOCO_REFUND, error: null });
      }
      applyCalls.push(args);
      return Promise.resolve({ data: { refund_status: "unresolved" }, error: null });
    },
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(DOCUMENTED_CHECKOUT_RESPONSE), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ message: "Not found" }), { status: 404 }));
    },
  });

  const res = await handler(new Request("https://example.invalid/reconcile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refundId: REFUND_ID }),
  }));
  assertEquals(res.status, 503, "404 lookup returns 503 unresolved");
  assertEquals(applyCalls[0].p_provider_outcome, "unresolved", "404 must NOT mark rejected");
});

Deno.test("documented Checkout GET + Refunds API (business/orders:read JWT) resolves succeeded, failed, and balance-discrepancy outcomes", async () => {
  const envMap: Record<string, string> = {
    CBBS_YOCO_SECRET_KEY: "sk_test_checkout_key",
    CBBS_YOCO_REFUNDS_JWT: "eyJ_test_business_orders_read_jwt",
  };

  // 1. Succeeded refund via paymentId linkage + consistent refundableAmount (50000 cents = R500)
  let lastOutcome = "";
  let refundAuthHeader = "";
  const okHandler = createHandler({
    env: (k) => envMap[k] ?? "",
    verifyOwnerAal2: () => Promise.resolve({ ok: true, userId: OWNER_ID }),
    rpc: (name, args) => {
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({ data: SAMPLE_YOCO_REFUND, error: null });
      }
      lastOutcome = String(args.p_provider_outcome);
      return Promise.resolve({ data: { refund_status: "succeeded", retained_amount: 500 }, error: null });
    },
    fetcher: (input, init) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(DOCUMENTED_CHECKOUT_RESPONSE), { status: 200 }));
      }
      assertEquals(url, "https://api.yoco.com/v1/refunds/rf_yoco_pending_1");
      refundAuthHeader = (init?.headers as Record<string, string>)["Authorization"] ?? "";
      return Promise.resolve(new Response(JSON.stringify({
        id: "rf_yoco_pending_1",
        paymentId: "pay_yoco_1000",
        amount: 30000,
        currency: "ZAR",
        status: "succeeded",
        refundableAmount: 50000,
        createdAt: "2026-12-31T00:00:00.000Z",
      }), { status: 200 }));
    },
  });
  const res1 = await okHandler(new Request("https://example.invalid/reconcile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refundId: REFUND_ID }),
  }));
  assertEquals(res1.status, 200, "verified succeeded");
  assertEquals(lastOutcome, "verified_succeeded");
  assertEquals(refundAuthHeader, "Bearer eyJ_test_business_orders_read_jwt", "uses Refunds API JWT");

  // 2. Documented Refunds API omits refundableAmount while webhook had discrepancy -> stays unresolved (hold preserved)
  const unverifiedBalHandler = createHandler({
    env: (k) => envMap[k] ?? "",
    verifyOwnerAal2: () => Promise.resolve({ ok: true, userId: OWNER_ID }),
    rpc: (name, args) => {
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({ data: SAMPLE_YOCO_REFUND, error: null });
      }
      lastOutcome = String(args.p_provider_outcome);
      return Promise.resolve({ data: { refund_status: "unresolved" }, error: null });
    },
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(DOCUMENTED_CHECKOUT_RESPONSE), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify({
        id: "rf_yoco_pending_1",
        checkoutId: "ch_yoco_1000",
        amount: 30000,
        currency: "ZAR",
        status: "succeeded",
        createdAt: "2026-12-31T00:00:00.000Z",
      }), { status: 200 }));
    },
  });
  const res2 = await unverifiedBalHandler(new Request("https://example.invalid/reconcile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refundId: REFUND_ID }),
  }));
  assertEquals(res2.status, 202, "unverified balance discrepancy stays unresolved");
  assertEquals(lastOutcome, "unresolved");

  // 3. Refunds API confirms failed refund
  const failHandler = createHandler({
    env: (k) => envMap[k] ?? "",
    verifyOwnerAal2: () => Promise.resolve({ ok: true, userId: OWNER_ID }),
    rpc: (name, args) => {
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({ data: SAMPLE_YOCO_REFUND, error: null });
      }
      lastOutcome = String(args.p_provider_outcome);
      return Promise.resolve({ data: { refund_status: "failed", retained_amount: 800 }, error: null });
    },
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(DOCUMENTED_CHECKOUT_RESPONSE), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify({
        id: "rf_yoco_pending_1",
        checkoutId: "ch_yoco_1000",
        amount: 30000,
        currency: "ZAR",
        status: "failed",
        createdAt: "2026-12-31T00:00:00.000Z",
      }), { status: 200 }));
    },
  });
  const res3 = await failHandler(new Request("https://example.invalid/reconcile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refundId: REFUND_ID }),
  }));
  assertEquals(res3.status, 200, "verified failed");
  assertEquals(lastOutcome, "verified_failed");
});

Deno.test("cbbs-refund-reconcile preserves PayFast refund as unresolved (no automated API)", async () => {
  let lastOutcome = "";
  const handler = createHandler({
    env: () => "",
    verifyOwnerAal2: () => Promise.resolve({ ok: true, userId: OWNER_ID }),
    rpc: (name, args) => {
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({
          data: { ...SAMPLE_YOCO_REFUND, provider_name: "payfast" },
          error: null,
        });
      }
      lastOutcome = String(args.p_provider_outcome);
      return Promise.resolve({ data: { refund_status: "unresolved" }, error: null });
    },
  });

  const res = await handler(new Request("https://example.invalid/reconcile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refundId: REFUND_ID }),
  }));
  assertEquals(res.status, 501, "PayFast returns 501 unresolved");
  assertEquals(lastOutcome, "unresolved");
});
