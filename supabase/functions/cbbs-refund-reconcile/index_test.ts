import { assertEquals } from "jsr:@std/assert@1";
import { createHandler, type RefundReconcileDependencies } from "./handler.ts";

const REFUND_ID = "88000000-0000-4000-8000-000000000001";
const OWNER_ID = "11000000-0000-4000-8000-000000000001";
const PAYMENT_ID = "pay_yoco_999";
const CHECKOUT_ID = "ch_yoco_1000";
// Documented Yoco Refunds API resource ID pattern: ^[A-Za-z0-9:-]+$ (no underscores).
const RESOURCE_ID = "2026-12-25:rf-0001";
const NOW_MS = Date.parse("2026-12-30T12:00:00.000Z");

function baseRefundRecord(overrides: Record<string, unknown> = {}) {
  return {
    refund_id: REFUND_ID,
    payment_transaction_id: "77000000-0000-4000-8000-000000000001",
    provider_name: "yoco",
    provider_refund_reference: null,
    provider_event_reference: "evt_1234567890",
    original_payment_reference: CHECKOUT_ID,
    original_payment_amount: 1000,
    original_payment_created_at: "2026-12-20T09:00:00.000Z",
    original_payment_completed_at: "2026-12-20T09:05:00.000Z",
    cumulative_succeeded_refunds: 0,
    mapped_refund_references: [],
    refund_amount: 200,
    refund_created_at: "2026-12-25T10:00:00.000Z",
    provider_completed_at: "2026-12-25T10:00:30.000Z",
    currency: "ZAR",
    status: "pending_reconciliation",
    reported_refundable_amount: 999,
    ...overrides,
  };
}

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

function documentedYocoRefund(overrides: Record<string, unknown> = {}) {
  return {
    id: RESOURCE_ID,
    payment_id: PAYMENT_ID,
    original_order_id: "ord-orig-1",
    order_id: "ord-ref-1",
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

Deno.test("unambiguous List Refunds mapping from evt_... webhook record resolves via Fetch Refund and persists real resource ID", async () => {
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
      if (url.startsWith("https://api.yoco.com/v1/refunds/?")) {
        assertEquals(auth, "Bearer eyJ_business_orders_read_jwt");
        return Promise.resolve(
          new Response(JSON.stringify({ data: [documentedYocoRefund()], next_cursor: null }), { status: 200 }),
        );
      }
      if (url === `https://api.yoco.com/v1/refunds/${encodeURIComponent(RESOURCE_ID)}`) {
        assertEquals(auth, "Bearer eyJ_business_orders_read_jwt");
        return Promise.resolve(new Response(JSON.stringify(documentedYocoRefund()), { status: 200 }));
      }
      return Promise.resolve(new Response("not found", { status: 404 }));
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.status, "succeeded");
  assertEquals(rpcCalls[1].args.p_provider_outcome, "verified_succeeded");
  assertEquals(rpcCalls[1].args.p_verified_refund_resource_id, RESOURCE_ID);
  assertEquals(rpcCalls[1].args.p_verified_refund_amount, 200);
  assertEquals(rpcCalls[1].args.p_verified_refundable_amount, 800);
  assertEquals(seenUrls.length, 3);
});

Deno.test("multiple candidate refund resources (ambiguous mapping) retains unresolved status and preserves hold", async () => {
  const candidate1 = documentedYocoRefund({ id: "2026-12-25:rf-0001" });
  const candidate2 = documentedYocoRefund({ id: "2026-12-25:rf-0002", created_at: "2026-12-25T10:15:00.000Z" });
  const { deps, rpcCalls } = makeDeps({
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ data: [candidate1, candidate2], next_cursor: null }), { status: 200 }),
      );
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 202);
  const body = await res.json();
  assertEquals(body.status, "unresolved");
  assertEquals(body.code, "provider_refund_mapping_ambiguous");
  assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
});

Deno.test("missing resource mapping (0 matching candidates in List Refunds) retains unresolved status and preserves hold", async () => {
  const { deps, rpcCalls } = makeDeps({
    fetcher: (input) => {
      const url = String(input);
      if (url.includes("/api/checkouts/")) {
        return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ data: [], next_cursor: null }), { status: 200 }));
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 202);
  const body = await res.json();
  assertEquals(body.status, "unresolved");
  assertEquals(body.code, "provider_refund_mapping_not_found");
  assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
});

Deno.test("multiple partial refunds across >31-day windows and multiple next_cursor pages resolve without double-counting", async () => {
  const windowQueries: Array<{ gte: string; lte: string; cursor: string | null }> = [];
  const refund1 = documentedYocoRefund({
    id: "2026-11-10:rf-prior-300",
    total_amount: { amount: 30000, currency: "ZAR" },
    created_at: "2026-11-10T10:00:00.000Z",
    processed_at: "2026-11-10T10:02:00.000Z",
  });
  const refund2 = documentedYocoRefund({
    id: RESOURCE_ID,
    total_amount: { amount: 20000, currency: "ZAR" },
    created_at: "2026-12-25T10:00:00.000Z",
    processed_at: "2026-12-25T10:01:00.000Z",
  });
  const unrelatedRefund = documentedYocoRefund({
    id: "2026-11-10:rf-other",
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
            mapped_refund_references: ["2026-11-10:rf-prior-300"],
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
      if (url.pathname === `/v1/refunds/${encodeURIComponent(RESOURCE_ID)}`) {
        return Promise.resolve(new Response(JSON.stringify(refund2), { status: 200 }));
      }
      if (url.pathname === "/v1/refunds/") {
        const gte = url.searchParams.get("created_at__gte") ?? "";
        const lte = url.searchParams.get("created_at__lte") ?? "";
        const cursor = url.searchParams.get("cursor");
        const diffDays = (Date.parse(lte) - Date.parse(gte)) / (24 * 60 * 60 * 1000);
        assertEquals(diffDays <= 31, true);
        windowQueries.push({ gte, lte, cursor });

        if (!cursor && gte.startsWith("2026-11-01")) {
          return Promise.resolve(
            new Response(JSON.stringify({ data: [unrelatedRefund, refund1], next_cursor: "cur_page_2" }), { status: 200 }),
          );
        }
        if (cursor === "cur_page_2") {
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
  assertEquals(windowQueries.length >= 3, true);
  assertEquals(rpcCalls[1].args.p_provider_outcome, "verified_succeeded");
  assertEquals(rpcCalls[1].args.p_verified_refund_resource_id, RESOURCE_ID);
  assertEquals(rpcCalls[1].args.p_verified_refundable_amount, 500);
});

Deno.test("complete refund leaves 0.00 remaining refundable balance", async () => {
  const fullRefund = documentedYocoRefund({
    id: "2026-12-25:rf-full-1000",
    total_amount: { amount: 100000, currency: "ZAR" },
  });
  const { deps, rpcCalls } = makeDeps({
    rpc: (name, args) => {
      rpcCalls.push({ name, args });
      if (name === "cbbs_get_refund_for_reconciliation") {
        return Promise.resolve({
          data: baseRefundRecord({ refund_amount: 1000 }),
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
      if (url.includes("/v1/refunds/?")) {
        return Promise.resolve(
          new Response(JSON.stringify({ data: [fullRefund], next_cursor: null }), { status: 200 }),
        );
      }
      return Promise.resolve(new Response(JSON.stringify(fullRefund), { status: 200 }));
    },
  });

  const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
  assertEquals(res.status, 200);
  assertEquals(rpcCalls[1].args.p_provider_outcome, "verified_succeeded");
  assertEquals(rpcCalls[1].args.p_verified_refundable_amount, 0);
});

Deno.test("failed, pending, rejected, and approved-without-processed_at statuses map conservatively", async () => {
  // failed -> verified_failed
  {
    const failedObj = documentedYocoRefund({ status: "failed", processed_at: null });
    const { deps, rpcCalls } = makeDeps({
      fetcher: (input) => {
        const url = String(input);
        if (url.includes("/api/checkouts/")) {
          return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
        }
        if (url.includes("/v1/refunds/?")) {
          return Promise.resolve(new Response(JSON.stringify({ data: [failedObj], next_cursor: null }), { status: 200 }));
        }
        return Promise.resolve(new Response(JSON.stringify(failedObj), { status: 200 }));
      },
    });
    const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
    assertEquals(res.status, 200);
    assertEquals((await res.json()).status, "failed");
    assertEquals(rpcCalls[1].args.p_provider_outcome, "verified_failed");
  }

  // pending -> unresolved
  {
    const pendingObj = documentedYocoRefund({ status: "pending", processed_at: null });
    const { deps, rpcCalls } = makeDeps({
      fetcher: (input) => {
        const url = String(input);
        if (url.includes("/api/checkouts/")) {
          return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
        }
        if (url.includes("/v1/refunds/?")) {
          return Promise.resolve(new Response(JSON.stringify({ data: [pendingObj], next_cursor: null }), { status: 200 }));
        }
        return Promise.resolve(new Response(JSON.stringify(pendingObj), { status: 200 }));
      },
    });
    const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
    assertEquals(res.status, 202);
    assertEquals((await res.json()).status, "unresolved");
    assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
  }

  // rejected -> rejected
  {
    const rejectedObj = documentedYocoRefund({ status: "rejected", processed_at: null });
    const { deps, rpcCalls } = makeDeps({
      fetcher: (input) => {
        const url = String(input);
        if (url.includes("/api/checkouts/")) {
          return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
        }
        if (url.includes("/v1/refunds/?")) {
          return Promise.resolve(new Response(JSON.stringify({ data: [rejectedObj], next_cursor: null }), { status: 200 }));
        }
        return Promise.resolve(new Response(JSON.stringify(rejectedObj), { status: 200 }));
      },
    });
    const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
    assertEquals(res.status, 200);
    assertEquals((await res.json()).status, "rejected");
    assertEquals(rpcCalls[1].args.p_provider_outcome, "rejected");
  }

  // approved without processed_at -> unresolved
  {
    const unprocessedObj = documentedYocoRefund({ status: "approved", processed_at: null });
    const { deps, rpcCalls } = makeDeps({
      fetcher: (input) => {
        const url = String(input);
        if (url.includes("/api/checkouts/")) {
          return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
        }
        if (url.includes("/v1/refunds/?")) {
          return Promise.resolve(new Response(JSON.stringify({ data: [unprocessedObj], next_cursor: null }), { status: 200 }));
        }
        return Promise.resolve(new Response(JSON.stringify(unprocessedObj), { status: 200 }));
      },
    });
    const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
    assertEquals(res.status, 202);
    assertEquals((await res.json()).status, "unresolved");
    assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
  }
});

Deno.test("stored resource ID mismatches (wrong id, wrong payment_id, wrong currency, wrong amount) are rejected", async () => {
  const cases = [
    documentedYocoRefund({ id: "2026-12-25:rf-WRONG" }),
    documentedYocoRefund({ payment_id: "pay_WRONG" }),
    documentedYocoRefund({ currency: "USD", total_amount: { amount: 20000, currency: "USD" } }),
    documentedYocoRefund({ total_amount: { amount: 15000, currency: "ZAR" } }),
  ];

  for (const badObj of cases) {
    const { deps, rpcCalls } = makeDeps({
      rpc: (name, args) => {
        rpcCalls.push({ name, args });
        if (name === "cbbs_get_refund_for_reconciliation") {
          return Promise.resolve({
            data: baseRefundRecord({ provider_refund_reference: RESOURCE_ID }),
            error: null,
          });
        }
        return Promise.resolve({ data: { refund_id: REFUND_ID, refund_status: "rejected" }, error: null });
      },
      fetcher: (input) => {
        const url = String(input);
        if (url.includes("/api/checkouts/")) {
          return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
        }
        if (url.includes("/v1/refunds/?")) {
          return Promise.resolve(new Response(JSON.stringify({ data: [documentedYocoRefund()], next_cursor: null }), { status: 200 }));
        }
        return Promise.resolve(new Response(JSON.stringify(badObj), { status: 200 }));
      },
    });
    const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
    assertEquals(res.status, 422);
    assertEquals(rpcCalls[1].args.p_provider_outcome, "rejected");
  }
});

Deno.test("incomplete List Refunds pagination, 404 Fetch Refund, and cumulative ledger mismatch preserve unresolved hold", async () => {
  // Incomplete pagination
  {
    const { deps, rpcCalls } = makeDeps({
      fetcher: (input) => {
        const url = new URL(String(input));
        if (url.hostname === "payments.yoco.com") {
          return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
        }
        if (!url.searchParams.get("cursor")) {
          return Promise.resolve(
            new Response(JSON.stringify({ data: [documentedYocoRefund()], next_cursor: "page_2" }), { status: 200 }),
          );
        }
        return Promise.resolve(new Response("upstream unavailable", { status: 503 }));
      },
    });
    const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
    assertEquals(res.status, 503);
    assertEquals((await res.json()).status, "unresolved");
    assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
  }

  // 404 on Fetch Refund
  {
    const { deps, rpcCalls } = makeDeps({
      fetcher: (input) => {
        const url = String(input);
        if (url.includes("/api/checkouts/")) {
          return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
        }
        if (url.includes("/v1/refunds/?")) {
          return Promise.resolve(new Response(JSON.stringify({ data: [documentedYocoRefund()], next_cursor: null }), { status: 200 }));
        }
        return Promise.resolve(new Response(JSON.stringify({ code: "not_found" }), { status: 404 }));
      },
    });
    const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
    assertEquals(res.status, 503);
    assertEquals((await res.json()).status, "unresolved");
    assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
  }

  // Cumulative mismatch with CBBS ledger (unrecorded extra refund at provider)
  {
    const extraRefund = documentedYocoRefund({
      id: "2026-12-25:rf-unrecorded-100",
      total_amount: { amount: 10000, currency: "ZAR" },
    });
    const { deps, rpcCalls } = makeDeps({
      fetcher: (input) => {
        const url = String(input);
        if (url.includes("/api/checkouts/")) {
          return Promise.resolve(new Response(JSON.stringify(documentedYocoCheckout()), { status: 200 }));
        }
        if (url.includes("/v1/refunds/?")) {
          return Promise.resolve(
            new Response(JSON.stringify({ data: [documentedYocoRefund(), extraRefund], next_cursor: null }), { status: 200 }),
          );
        }
        return Promise.resolve(new Response(JSON.stringify(documentedYocoRefund()), { status: 200 }));
      },
    });
    const res = await createHandler(deps)(post({ refundId: REFUND_ID }));
    assertEquals(res.status, 202);
    assertEquals((await res.json()).status, "unresolved");
    assertEquals(rpcCalls[1].args.p_provider_outcome, "unresolved");
  }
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
