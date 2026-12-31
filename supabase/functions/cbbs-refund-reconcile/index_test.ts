import { assertEquals } from "jsr:@std/assert@1";
import { createHandler, type RefundReconcileDependencies } from "./handler.ts";

const REFUND_ID = "88000000-0000-4000-8000-000000000001";
const OWNER_ID = "11000000-0000-4000-8000-000000000001";
const PAYMENT_ID = "pay_yoco_999";
const CHECKOUT_ID = "ch_yoco_1000";
const NOW_MS = Date.parse("2026-12-30T12:00:00.000Z");

function baseRefundRecord(overrides: Record<string, unknown> = {}) {
  return {
    refund_id: REFUND_ID,
    payment_transaction_id: "77000000-0000-4000-8000-000000000001",
    provider_name: "yoco",
    provider_refund_reference: "rf_yoco_200",
    original_payment_reference: CHECKOUT_ID,
    original_payment_amount: 1000,
    original_payment_created_at: "2026-12-20T09:00:00.000Z",
    original_payment_completed_at: "2026-12-20T09:05:00.000Z",
    cumulative_succeeded_refunds: 0,
    refund_amount: 200,
    refund_created_at: "2026-12-25T10:00:00.000Z",
    currency: "ZAR",
    status: "pending_reconciliation",
    reported_refundable_amount: 999,
    ...overrides,
  };
}

// Realistic Yoco Checkout GET response (does NOT include refunds[] or refundableAmount).
function documentedYocoCheckout(overrides: Record<string, unknown> = {}) {
  return {
    id: CHECKOUT_ID,
    amount: 100000,
    currency: "ZAR",
    status: "completed",
    paymentId: PAYMENT_ID,
    createdDate: "2026-12-20T09:00:00.000Z",
    ...overrides,
  };
}

// Realistic Yoco Refunds API (GET /v1/refunds/:id and GET /v1/refunds/ items) object.
function documentedYocoRefund(overrides: Record<string, unknown> = {}) {
  return {
    id: "rf_yoco_200",
    payment_id: PAYMENT_ID,
    original_order_id: "ord_orig_1",
    order_id: "ord_ref_1",
    status: "approved",
    currency: "ZAR",
    total_amount: { amount: 20000, currency: "ZAR" },
    payment_method: "card",
    refund_type: "credit_return",
    display_name: "Refund",
    receipt_number: "RCP-200",
    created_at: "2026-12-25T10:00:00.000Z",
    processed_at: "2026-12-25T10:01:00.000Z",
    updated_at: "2026-12-25T10:01:00.000Z",
    ...overrides,
  };
}

function makeDeps(overrides: Partial<RefundReconcileDependencies> = {}): {
  deps: RefundReconcileDependencies;
  rpcCalls: Array<{ name: string; args: Record<string, unknown> }>;
} {
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const deps: RefundReconcileDependencies = {
    env: (name) => {
      if (name === "CBBS_YOCO_SECRET_KEY") return "sk_test_yoco_checkout";
      if (name === "CBBS_YOCO_REFUNDS_JWT") return "eyJ_business_orders_read_jwt";
      return "";
    },
    verifyOwnerAal2: () => Promise.resolve({ ok: true, userId: OWNER_ID }),
    now: () => NOW_MS,
    rpc: (name, args) => {
      rpcCalls.push({ name, args });
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({ data: baseRefundRecord(), error: null });
      }
      return Promise.resolve({
        data: { refund_id: REFUND_ID, refund_status: args.p_provider_outcome },
        error: null,
      });
    },
    ...overrides,
  };
  return { deps, rpcCalls };
}

function post(body: Record<string, unknown>): Request {
  return new Request("https://example.invalid/functions/v1/cbbs-refund-reconcile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

Deno.test("non-owner or AAL1 caller is rejected before any lookup", async () => {
  const { deps, rpcCalls } = makeDeps({
    verifyOwnerAal2: () => Promise.resolve({ ok: false, status: 403, code: "owner_aal2_required" }),
  });
  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 403);
  assertEquals(rpcCalls.length, 0);
});

Deno.test("missing Yoco Refunds API JWT leaves refund unresolved and preserves hold", async () => {
  const { deps, rpcCalls } = makeDeps({
    env: (name) => (name === "CBBS_YOCO_SECRET_KEY" ? "sk_test_yoco_checkout" : ""),
    fetcher: () => Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 })),
  });
  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 503);
  const body = await res.json();
  assertEquals(body.status, "unresolved");
  assertEquals(body.code, "yoco_refunds_jwt_not_configured");
  assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
});

Deno.test("approved refund resolves succeeded only after Fetch Refund + List Refunds verify cumulative balance", async () => {
  const seenUrls: string[] = [];
  const { deps, rpcCalls } = makeDeps({
    fetcher: (input, init) => {
      const url = String(input);
      seenUrls.push(url);
      const auth = (init?.headers as Record<string, string>)?.Authorization;
      if (url.startsWith("https://payments.yoco.com/api/checkouts/")) {
        assertEquals(auth, "Bearer sk_test_yoco_checkout");
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      if (url === "https://api.yoco.com/v1/refunds/rf_yoco_200") {
        assertEquals(auth, "Bearer eyJ_business_orders_read_jwt");
        return Promise.resolve(new Response(JSON.stringify(documentedYocoRefund()), { status: 200 }));
      }
      if (url.startsWith("https://api.yoco.com/v1/refunds/?")) {
        assertEquals(auth, "Bearer eyJ_business_orders_read_jwt");
        return Promise.resolve(
          new Response(JSON.stringify({ data: [documentedYocoRefund()], next_cursor: null }), { status: 200 }),
        );
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.status, "succeeded");
  assertEquals(rpcCalls[1].args.p_provider_outcome, "verified_succeeded");
  assertEquals(rpcCalls[1].args.p_provider_refund_status, "approved");
  assertEquals(rpcCalls[1].args.p_verified_refund_amount, 200);
  assertEquals(rpcCalls[1].args.p_verified_refundable_amount, 800);
  assertEquals(seenUrls.length, 3);
});

Deno.test("multiple partial refunds across >31-day windows and multiple next_cursor pages resolve without double-counting", async () => {
  const windowQueries: Array<{ gte: string; lte: string; cursor: string | null }> = [];
  const refund1 = documentedYocoRefund({
    id: "rf_yoco_prior_300",
    total_amount: { amount: 30000, currency: "ZAR" },
    created_at: "2026-11-10T10:00:00.000Z",
    processed_at: "2026-11-10T10:02:00.000Z",
  });
  const refund2 = documentedYocoRefund({
    id: "rf_yoco_200",
    total_amount: { amount: 20000, currency: "ZAR" },
    created_at: "2026-12-25T10:00:00.000Z",
    processed_at: "2026-12-25T10:01:00.000Z",
  });
  const unrelatedRefund = documentedYocoRefund({
    id: "rf_other_payment",
    payment_id: "pay_someone_else",
    total_amount: { amount: 99900, currency: "ZAR" },
  });

  const { deps, rpcCalls } = makeDeps({
    rpc: (name, args) => {
      rpcCalls.push({ name, args });
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({
          data: baseRefundRecord({
            original_payment_created_at: "2026-11-01T09:00:00.000Z",
            original_payment_completed_at: "2026-11-01T09:05:00.000Z",
            cumulative_succeeded_refunds: 300,
            refund_amount: 200,
          }),
          error: null,
        });
      }
      return Promise.resolve({ data: { refund_id: REFUND_ID, refund_status: "succeeded" }, error: null });
    },
    fetcher: (input) => {
      const url = new URL(String(input));
      if (url.hostname === "payments.yoco.com") {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      if (url.pathname === "/v1/refunds/rf_yoco_200") {
        return Promise.resolve(new Response(JSON.stringify(refund2), { status: 200 }));
      }
      if (url.pathname === "/v1/refunds/") {
        const gte = url.searchParams.get("created_at__gte") ?? "";
        const lte = url.searchParams.get("created_at__lte") ?? "";
        const cursor = url.searchParams.get("cursor");
        // Verify every single List Refunds call respects Yoco's 31-day maximum range!
        const diffDays = (Date.parse(lte) - Date.parse(gte)) / (24 * 60 * 60 * 1000);
        assertEquals(diffDays <= 31, true);
        windowQueries.push({ gte, lte, cursor });

        if (!cursor && gte.startsWith("2026-11-01")) {
          return Promise.resolve(
            new Response(JSON.stringify({ data: [unrelatedRefund, refund1], next_cursor: "cur_page_2" }), { status: 200 }),
          );
        }
        if (cursor === "cur_page_2") {
          // Intentionally repeat refund1 to prove deduplication prevents double-counting.
          return Promise.resolve(
            new Response(JSON.stringify({ data: [refund1], next_cursor: null }), { status: 200 }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ data: [refund2], next_cursor: null }), { status: 200 }),
        );
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 200);
  assertEquals(windowQueries.length >= 3, true); // Multiple 30-day windows + next_cursor page
  assertEquals(rpcCalls[1].args.p_provider_outcome, "verified_succeeded");
  assertEquals(rpcCalls[1].args.p_verified_refundable_amount, 500); // 1000 - (300 + 200)
});

Deno.test("complete refund leaves 0.00 remaining refundable balance", async () => {
  const fullRefund = documentedYocoRefund({
    id: "rf_yoco_full",
    total_amount: { amount: 100000, currency: "ZAR" },
  });
  const { deps, rpcCalls } = makeDeps({
    rpc: (name, args) => {
      rpcCalls.push({ name, args });
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({
          data: baseRefundRecord({
            provider_refund_reference: "rf_yoco_full",
            refund_amount: 1000,
          }),
          error: null,
        });
      }
      return Promise.resolve({ data: { refund_id: REFUND_ID, refund_status: "succeeded" }, error: null });
    },
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      if (url.endsWith("/v1/refunds/rf_yoco_full")) {
        return Promise.resolve(new Response(JSON.stringify(fullRefund), { status: 200 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ data: [fullRefund], next_cursor: null }), { status: 200 }),
      );
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 200);
  assertEquals(rpcCalls[1].args.p_provider_outcome, "verified_succeeded");
  assertEquals(rpcCalls[1].args.p_verified_refundable_amount, 0);
});

Deno.test("failed refund resolves as verified_failed", async () => {
  const { deps, rpcCalls } = makeDeps({
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify(documentedYocoRefund({ status: "failed", processed_at: null })), { status: 200 }),
      );
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.status, "failed");
  assertEquals(rpcCalls[1].args.p_provider_outcome, "verified_failed");
});

Deno.test("pending refund retains unresolved status and preserves hold", async () => {
  const { deps, rpcCalls } = makeDeps({
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify(documentedYocoRefund({ status: "pending", processed_at: null })), { status: 200 }),
      );
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 202);
  const body = await res.json();
  assertEquals(body.status, "unresolved");
  assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
});

Deno.test("rejected refund resolves as rejected when provider conclusively confirms rejection", async () => {
  const { deps, rpcCalls } = makeDeps({
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify(documentedYocoRefund({ status: "rejected", processed_at: null })), { status: 200 }),
      );
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.status, "rejected");
  assertEquals(rpcCalls[1].args.p_provider_outcome, "rejected");
});

Deno.test("approved refund without processed_at retains unresolved status", async () => {
  const { deps, rpcCalls } = makeDeps({
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify(documentedYocoRefund({ status: "approved", processed_at: null })), { status: 200 }),
      );
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 202);
  const body = await res.json();
  assertEquals(body.status, "unresolved");
  assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
});

Deno.test("incorrect refund ID is rejected", async () => {
  const { deps, rpcCalls } = makeDeps({
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify(documentedYocoRefund({ id: "rf_WRONG" })), { status: 200 }),
      );
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 422);
  assertEquals(rpcCalls[1].args.p_provider_outcome, "rejected");
});

Deno.test("incorrect payment_id is rejected", async () => {
  const { deps, rpcCalls } = makeDeps({
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify(documentedYocoRefund({ payment_id: "pay_WRONG" })), { status: 200 }),
      );
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 422);
  assertEquals(rpcCalls[1].args.p_provider_outcome, "rejected");
});

Deno.test("incorrect currency is rejected", async () => {
  const { deps, rpcCalls } = makeDeps({
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      return Promise.resolve(
        new Response(
          JSON.stringify(documentedYocoRefund({ currency: "USD", total_amount: { amount: 20000, currency: "USD" } })),
          { status: 200 },
        ),
      );
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 422);
  assertEquals(rpcCalls[1].args.p_provider_outcome, "rejected");
});

Deno.test("amount mismatch is rejected", async () => {
  const { deps, rpcCalls } = makeDeps({
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      return Promise.resolve(
        new Response(
          JSON.stringify(documentedYocoRefund({ total_amount: { amount: 15000, currency: "ZAR" } })),
          { status: 200 },
        ),
      );
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 422);
  assertEquals(rpcCalls[1].args.p_provider_outcome, "rejected");
});

Deno.test("missing (404) or incomplete Fetch Refund response preserves unresolved hold", async () => {
  // 404 case
  {
    const { deps, rpcCalls } = makeDeps({
      fetcher: (input) => {
        if (String(input).includes("/api/checkouts/")) {
          return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
        }
        return Promise.resolve(new Response(JSON.stringify({ code: "not_found" }), { status: 404 }));
      },
    });
    const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
    assertEquals(res.status, 503);
    assertEquals((await res.json()).status, "unresolved");
    assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
  }

  // Incomplete payload (missing total_amount)
  {
    const { deps, rpcCalls } = makeDeps({
      fetcher: (input) => {
        if (String(input).includes("/api/checkouts/")) {
          return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
        }
        return Promise.resolve(
          new Response(JSON.stringify({ id: "rf_yoco_200", payment_id: PAYMENT_ID, status: "approved" }), { status: 200 }),
        );
      },
    });
    const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
    assertEquals(res.status, 502);
    assertEquals((await res.json()).status, "unresolved");
    assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
  }
});

Deno.test("incomplete List Refunds pagination preserves unresolved hold", async () => {
  const { deps, rpcCalls } = makeDeps({
    fetcher: (input) => {
      const url = new URL(String(input));
      if (url.hostname === "payments.yoco.com") {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      if (url.pathname === "/v1/refunds/rf_yoco_200") {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoRefund()), { status: 200 }));
      }
      if (!url.searchParams.get("cursor")) {
        return Promise.resolve(
          new Response(JSON.stringify({ data: [documentedYocoRefund()], next_cursor: "page_2" }), { status: 200 }),
        );
      }
      // Second page fails with 503 -> MUST NOT treat page 1 as complete!
      return Promise.resolve(new Response("upstream unavailable", { status: 503 }));
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 503);
  const body = await res.json();
  assertEquals(body.status, "unresolved");
  assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
});

Deno.test("List Refunds cumulative mismatch with CBBS ledger preserves unresolved hold", async () => {
  // Provider shows an extra approved R100 refund not yet in CBBS ledger -> keep unresolved!
  const extraRefund = documentedYocoRefund({
    id: "rf_unrecorded_100",
    total_amount: { amount: 10000, currency: "ZAR" },
  });
  const { deps, rpcCalls } = makeDeps({
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      if (url.endsWith("/v1/refunds/rf_yoco_200")) {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoRefund()), { status: 200 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ data: [documentedYocoRefund(), extraRefund], next_cursor: null }), { status: 200 }),
      );
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 202);
  assertEquals((await res.json()).status, "unresolved");
  assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
});

Deno.test("PayFast refund remains unresolved when automated query API is unavailable", async () => {
  const { deps, rpcCalls } = makeDeps({
    rpc: (name, args) => {
      rpcCalls.push({ name, args });
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({ data: baseRefundRecord({ provider_name: "payfast" }), error: null });
      }
      return Promise.resolve({ data: { refund_id: REFUND_ID, refund_status: "unresolved" }, error: null });
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 501);
  assertEquals((await res.json()).status, "unresolved");
  assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
});
