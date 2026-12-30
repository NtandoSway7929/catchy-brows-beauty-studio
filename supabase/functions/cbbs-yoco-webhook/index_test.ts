import { createHandler, signYocoWebhookPayload } from "./handler.ts";

function assertEquals(actual: unknown, expected: unknown, label = "") {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Assertion failed ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test("cbbs-yoco-webhook verifies HMAC-SHA256 signature, enforces replay window, and reconciles", async () => {
  const fixedNow = 1_767_139_200_000; // 2026-12-31T00:00:00Z
  const secret = "whsec_" + btoa("cbbs-yoco-test-webhook-secret-32b!");
  const envMap: Record<string, string> = {
    CBBS_YOCO_WEBHOOK_SECRET: secret,
  };

  let rpcArgs: Record<string, unknown> | null = null;
  const handler = createHandler({
    env: (name) => envMap[name] ?? "",
    rpc: (_name, args) => {
      rpcArgs = args;
      return Promise.resolve({ data: { duplicate: false, reconciliation_status: "processed" }, error: null });
    },
    now: () => fixedNow,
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
  const ts = String(Math.floor(fixedNow / 1000));
  const sig = await signYocoWebhookPayload(secret, "msg_123", ts, rawBody);

  const okRes = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_123",
      "webhook-timestamp": ts,
      "webhook-signature": sig,
    },
    body: rawBody,
  }));
  assertEquals(okRes.status, 200, "valid webhook");
  assertEquals((rpcArgs as Record<string, unknown> | null)?.p_provider_name, "yoco");
  assertEquals((rpcArgs as Record<string, unknown> | null)?.p_verified_amount, 750);
  assertEquals((rpcArgs as Record<string, unknown> | null)?.p_provider_transaction_reference, "ch_test_12345");

  // Replayed old timestamp (>3 min) must be rejected
  const staleTs = String(Math.floor(fixedNow / 1000) - 600);
  const staleSig = await signYocoWebhookPayload(secret, "msg_124", staleTs, rawBody);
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

  // Bad signature must be rejected
  const badRes = await handler(new Request("https://example.invalid/yoco", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "webhook-id": "msg_125",
      "webhook-timestamp": ts,
      "webhook-signature": "v1,invalidSignature==",
    },
    body: rawBody,
  }));
  assertEquals(badRes.status, 401, "bad signature rejected");
});
