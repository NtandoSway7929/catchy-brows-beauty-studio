import { createHandler, signYocoWebhookPayload, type RpcName } from "./handler.ts";

function assertEquals(actual: unknown, expected: unknown, label = "") {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Assertion failed ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const FIXED_NOW = 1_767_139_200_000;
const TS = String(Math.floor(FIXED_NOW / 1000));
const SECRET = "whsec_" + btoa("cbbs-yoco-test-webhook-secret-32b!");

Deno.test("cbbs-yoco-webhook verifies payment.succeeded, enforces replay window, and rejects bad signatures", async () => {
  let calledRpc: RpcName | null = null;
  let rpcArgs: Record<string, unknown> | null = null;
  const handler = createHandler({
    env: (name) => name === "CBBS_YOCO_WEBHOOK_SECRET" ? SECRET : "",
    rpc: (name, args) => {
      calledRpc = name;
      rpcArgs = args;
      return Promise.resolve({ data: { duplicate: false, reconciliation_status: "processed" }, error: null });
    },
    now: () => FIXED_NOW,
  });

  const rawBody = JSON.stringify({
    id: "evt_yoco_1",
    type: "payment.succeeded",
    createdDate: "2026-12-31T00:00:00.000Z",
    payload: {
      id: "pay_123",
      amount: 75000,
      currency: "ZAR",
      metadata: { checkoutId: "ch_test_12345" },
    },
  });
  const sig = await signYocoWebhookPayload(SECRET, "msg_123", TS, rawBody);

  const okRes = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_123",
      "webhook-timestamp": TS,
      "webhook-signature": sig,
    },
    body: rawBody,
  }));
  assertEquals(okRes.status, 200, "valid webhook");
  assertEquals(calledRpc, "cbbs_record_verified_payment_provider_event");
  assertEquals((rpcArgs as Record<string, unknown> | null)?.p_verified_amount, 750);
  assertEquals((rpcArgs as Record<string, unknown> | null)?.p_provider_transaction_reference, "ch_test_12345");

  // Replayed old timestamp (>3 min) rejected
  const staleTs = String(Math.floor(FIXED_NOW / 1000) - 600);
  const staleSig = await signYocoWebhookPayload(SECRET, "msg_124", staleTs, rawBody);
  const staleRes = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_124",
      "webhook-timestamp": staleTs,
      "webhook-signature": staleSig,
    },
    body: rawBody,
  }));
  assertEquals(staleRes.status, 401, "stale timestamp rejected");

  // Bad signature rejected
  const badRes = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_125",
      "webhook-timestamp": TS,
      "webhook-signature": "v1,invalidSignature==",
    },
    body: rawBody,
  }));
  assertEquals(badRes.status, 401, "bad signature rejected");
});

Deno.test("cbbs-yoco-webhook parses refund.succeeded and refund.failed without confusing refund ID and checkout ID", async () => {
  const calls: Array<{ name: RpcName; args: Record<string, unknown> }> = [];
  const handler = createHandler({
    env: (name) => name === "CBBS_YOCO_WEBHOOK_SECRET" ? SECRET : "",
    rpc: (name, args) => {
      calls.push({ name, args });
      return Promise.resolve({ data: { refund_id: "ref-uuid", duplicate: false }, error: null });
    },
    now: () => FIXED_NOW,
  });

  // Partial refund: R200 refunded against R1,000 -> refundableAmount = R800 (80000 cents)
  const partialBody = JSON.stringify({
    id: "evt_ref_1",
    type: "refund.succeeded",
    createdDate: "2026-12-31T00:00:00.000Z",
    payload: {
      id: "rf_yoco_999",
      amount: 20000,
      refundableAmount: 80000,
      currency: "ZAR",
      metadata: { checkoutId: "ch_original_1000" },
    },
  });
  const sig1 = await signYocoWebhookPayload(SECRET, "msg_ref_1", TS, partialBody);
  const res1 = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_ref_1",
      "webhook-timestamp": TS,
      "webhook-signature": sig1,
    },
    body: partialBody,
  }));
  assertEquals(res1.status, 200, "partial refund ok");
  assertEquals(calls[0].name, "cbbs_record_payment_refund_event");
  assertEquals(calls[0].args.p_provider_refund_reference, "rf_yoco_999", "refund ID preserved");
  assertEquals(calls[0].args.p_original_payment_reference, "ch_original_1000", "original checkout ID preserved");
  assertEquals(calls[0].args.p_refund_amount, 200, "minor units to ZAR");
  assertEquals(calls[0].args.p_reported_refundable_amount, 800, "refundableAmount to ZAR");

  // Failed refund event
  const failedBody = JSON.stringify({
    id: "evt_ref_2",
    type: "refund.failed",
    createdDate: "2026-12-31T00:00:00.000Z",
    payload: {
      id: "rf_yoco_fail",
      amount: 15000,
      refundableAmount: 80000,
      currency: "ZAR",
      metadata: { checkoutId: "ch_original_1000" },
    },
  });
  const sig2 = await signYocoWebhookPayload(SECRET, "msg_ref_2", TS, failedBody);
  const res2 = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_ref_2",
      "webhook-timestamp": TS,
      "webhook-signature": sig2,
    },
    body: failedBody,
  }));
  assertEquals(res2.status, 200, "failed refund recorded");
  assertEquals(calls[1].args.p_event_type, "refund.failed");
  assertEquals(calls[1].args.p_refund_amount, 150);

  // Invalid negative refundableAmount rejected with 400
  const badRefundable = JSON.stringify({
    id: "evt_ref_3",
    type: "refund.succeeded",
    createdDate: "2026-12-31T00:00:00.000Z",
    payload: {
      id: "rf_yoco_bad",
      amount: 10000,
      refundableAmount: -500,
      currency: "ZAR",
      metadata: { checkoutId: "ch_original_1000" },
    },
  });
  const sig3 = await signYocoWebhookPayload(SECRET, "msg_ref_3", TS, badRefundable);
  const res3 = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_ref_3",
      "webhook-timestamp": TS,
      "webhook-signature": sig3,
    },
    body: badRefundable,
  }));
  assertEquals(res3.status, 400, "negative refundableAmount rejected");

  // Missing checkoutId rejected (never falls back to refund payload.id)
  const missingCheckout = JSON.stringify({
    id: "evt_ref_4",
    type: "refund.succeeded",
    createdDate: "2026-12-31T00:00:00.000Z",
    payload: {
      id: "rf_yoco_no_checkout",
      amount: 10000,
      currency: "ZAR",
      metadata: {},
    },
  });
  const sig4 = await signYocoWebhookPayload(SECRET, "msg_ref_4", TS, missingCheckout);
  const res4 = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_ref_4",
      "webhook-timestamp": TS,
      "webhook-signature": sig4,
    },
    body: missingCheckout,
  }));
  assertEquals(res4.status, 400, "missing checkoutId rejected");
});
