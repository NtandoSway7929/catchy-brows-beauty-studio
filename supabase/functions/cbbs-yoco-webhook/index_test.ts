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

Deno.test("cbbs-yoco-webhook accepts official Yoco refund webhooks where event.id === payload.id and separates event ID from refund resource ID", async () => {
  const calls: Array<{ name: RpcName; args: Record<string, unknown> }> = [];
  const handler = createHandler({
    env: (name) => name === "CBBS_YOCO_WEBHOOK_SECRET" ? SECRET : "",
    rpc: (name, args) => {
      calls.push({ name, args });
      const isDup = calls.length === 2;
      return Promise.resolve({ data: { refund_id: "ref-uuid", duplicate: isDup }, error: null });
    },
    now: () => FIXED_NOW,
  });

  // 1. Official Yoco partial refund webhook example: event.id === payload.id === "evt_1234567890"
  const partialBody = JSON.stringify({
    id: "evt_1234567890",
    type: "refund.succeeded",
    createdDate: "2026-12-31T00:00:00.000Z",
    payload: {
      id: "evt_1234567890",
      type: "refund",
      mode: "test",
      status: "succeeded",
      createdDate: "2026-12-31T00:00:00.000Z",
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
  assertEquals(res1.status, 200, "official equal-ID partial refund accepted");
  assertEquals(calls[0].name, "cbbs_record_payment_refund_event");
  assertEquals(calls[0].args.p_provider_event_key, "msg_ref_1", "webhook-id used for idempotency");
  assertEquals(calls[0].args.p_provider_event_reference, "evt_1234567890", "event.id stored separately");
  assertEquals(calls[0].args.p_provider_refund_reference, null, "never treats evt_... as Refunds API resource ID");
  assertEquals(calls[0].args.p_original_payment_reference, "ch_original_1000", "original checkout ID preserved");
  assertEquals(calls[0].args.p_refund_amount, 200, "minor units to ZAR");
  assertEquals(calls[0].args.p_reported_refundable_amount, 800, "refundableAmount to ZAR");

  // 2. Duplicate webhook delivery passes identical idempotency key cleanly
  const resDup = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_ref_1",
      "webhook-timestamp": TS,
      "webhook-signature": sig1,
    },
    body: partialBody,
  }));
  assertEquals(resDup.status, 200, "duplicate webhook handled idempotently");
  const dupBody = await resDup.json();
  assertEquals(dupBody.result.duplicate, true, "duplicate flag preserved");

  // 3. Official Yoco full refund webhook example (refundableAmount = 0, equal event.id & payload.id)
  const fullBody = JSON.stringify({
    id: "evt_full_987654",
    type: "refund.succeeded",
    createdDate: "2026-12-31T00:00:00.000Z",
    payload: {
      id: "evt_full_987654",
      type: "refund",
      mode: "test",
      status: "succeeded",
      createdDate: "2026-12-31T00:00:00.000Z",
      amount: 100000,
      refundableAmount: 0,
      currency: "ZAR",
      metadata: { checkoutId: "ch_original_1000" },
    },
  });
  const sigFull = await signYocoWebhookPayload(SECRET, "msg_ref_full", TS, fullBody);
  const resFull = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_ref_full",
      "webhook-timestamp": TS,
      "webhook-signature": sigFull,
    },
    body: fullBody,
  }));
  assertEquals(resFull.status, 200, "full refund accepted");
  assertEquals(calls[2].args.p_refund_amount, 1000);
  assertEquals(calls[2].args.p_reported_refundable_amount, 0);
  assertEquals(calls[2].args.p_provider_refund_reference, null);

  // 4. Failed refund event with equal event.id and payload.id
  const failedBody = JSON.stringify({
    id: "evt_fail_555",
    type: "refund.failed",
    createdDate: "2026-12-31T00:00:00.000Z",
    payload: {
      id: "evt_fail_555",
      type: "refund",
      mode: "test",
      status: "failed",
      amount: 15000,
      refundableAmount: 80000,
      currency: "ZAR",
      metadata: { checkoutId: "ch_original_1000" },
    },
  });
  const sigFail = await signYocoWebhookPayload(SECRET, "msg_ref_fail", TS, failedBody);
  const resFail = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_ref_fail",
      "webhook-timestamp": TS,
      "webhook-signature": sigFail,
    },
    body: failedBody,
  }));
  assertEquals(resFail.status, 200, "failed refund recorded");
  assertEquals(calls[3].args.p_event_type, "refund.failed");
  assertEquals(calls[3].args.p_refund_amount, 150);
  assertEquals(calls[3].args.p_provider_event_reference, "evt_fail_555");
  assertEquals(calls[3].args.p_provider_refund_reference, null);

  // 5. Invalid negative refundableAmount rejected with 400
  const badRefundable = JSON.stringify({
    id: "evt_ref_bad",
    type: "refund.succeeded",
    createdDate: "2026-12-31T00:00:00.000Z",
    payload: {
      id: "evt_ref_bad",
      type: "refund",
      amount: 10000,
      refundableAmount: -500,
      currency: "ZAR",
      metadata: { checkoutId: "ch_original_1000" },
    },
  });
  const sigBad = await signYocoWebhookPayload(SECRET, "msg_ref_bad", TS, badRefundable);
  const resBad = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_ref_bad",
      "webhook-timestamp": TS,
      "webhook-signature": sigBad,
    },
    body: badRefundable,
  }));
  assertEquals(resBad.status, 400, "negative refundableAmount rejected");

  // 6. Missing checkoutId rejected (never falls back to payload.id)
  const missingCheckout = JSON.stringify({
    id: "evt_ref_no_ch",
    type: "refund.succeeded",
    createdDate: "2026-12-31T00:00:00.000Z",
    payload: {
      id: "evt_ref_no_ch",
      type: "refund",
      amount: 10000,
      currency: "ZAR",
      metadata: {},
    },
  });
  const sigNoCh = await signYocoWebhookPayload(SECRET, "msg_ref_noch", TS, missingCheckout);
  const resNoCh = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_ref_noch",
      "webhook-timestamp": TS,
      "webhook-signature": sigNoCh,
    },
    body: missingCheckout,
  }));
  assertEquals(resNoCh.status, 400, "missing checkoutId rejected");
});
