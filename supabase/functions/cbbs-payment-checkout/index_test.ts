import { createHandler } from "./handler.ts";
import { buildPayFastSignature, md5Hex } from "./payfast.ts";

function assertEquals(actual: unknown, expected: unknown, label = "") {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Assertion failed ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test("md5Hex matches RFC 1321 test vectors", () => {
  assertEquals(md5Hex(""), "d41d8cd98f00b204e9800998ecf8427e", "empty");
  assertEquals(md5Hex("abc"), "900150983cd24fb0d6963f7d28e17f72", "abc");
  assertEquals(md5Hex("message digest"), "f96b697d7cb7938d525a2f31aaf161d0", "message digest");
});

Deno.test("cbbs-payment-checkout creates signed PayFast sandbox checkout", async () => {
  let recordedRpcArgs: Record<string, unknown> | null = null;
  const secret = "s".repeat(40);
  const envMap: Record<string, string> = {
    CBBS_PAYMENT_WORKER_SECRET: secret,
    CBBS_PAYFAST_MODE: "sandbox",
    CBBS_PAYFAST_MERCHANT_ID: "10000100",
    CBBS_PAYFAST_MERCHANT_KEY: "46f0cd694581a",
    CBBS_PAYFAST_PASSPHRASE: "jt7NOE43FZPn",
  };
  const handler = createHandler({
    env: (name) => envMap[name] ?? "",
    rpc: (_name, args) => {
      recordedRpcArgs = args;
      return Promise.resolve({ data: { checkout_attempt_id: "11111111-1111-4111-8111-111111111111" }, error: null });
    },
  });

  const res = await handler(new Request("https://example.invalid/checkout", {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "payfast",
      obligationId: "22222222-2222-4222-8222-222222222222",
      amountZar: 450,
      itemName: "Combination Brows Deposit",
      returnUrl: "https://catchybrowsbeautystudio.co.za/account",
      cancelUrl: "https://catchybrowsbeautystudio.co.za/account",
      notifyUrl: "https://bvqelwkeoqfzdacaoerp.supabase.co/functions/v1/cbbs-payfast-itn",
    }),
  }));

  assertEquals(res.status, 201, "status");
  const body = await res.json();
  assertEquals(body.provider, "payfast");
  assertEquals(body.mode, "sandbox");
  assertEquals(body.checkoutUrl, "https://sandbox.payfast.co.za/eng/process");
  assertEquals(body.formFields.amount, "450.00");
  assertEquals(typeof body.formFields.signature, "string");
  assertEquals(body.formFields.signature.length, 32);
  const recomputed = buildPayFastSignature(
    Object.entries(body.formFields as Record<string, string>),
    "jt7NOE43FZPn",
  );
  assertEquals(body.formFields.signature, recomputed, "signature roundtrip");
  assertEquals((recordedRpcArgs as Record<string, unknown> | null)?.p_provider_name, "payfast");
});

Deno.test("cbbs-payment-checkout creates Yoco sandbox checkout and blocks live key in sandbox mode", async () => {
  const secret = "s".repeat(40);
  const envMap: Record<string, string> = {
    CBBS_PAYMENT_WORKER_SECRET: secret,
    CBBS_YOCO_MODE: "sandbox",
    CBBS_YOCO_SECRET_KEY: "sk_test_cbbs_dummy_key_for_unit_tests",
  };
  let capturedBody: Record<string, unknown> | null = null;
  const handler = createHandler({
    env: (name) => envMap[name] ?? "",
    rpc: () => Promise.resolve({ data: { checkout_attempt_id: "33333333-3333-4333-8333-333333333333" }, error: null }),
    fetcher: (_input, init) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return Promise.resolve(new Response(JSON.stringify({
        id: "ch_test_12345",
        redirectUrl: "https://c.yoco.com/checkout/ch_test_12345",
      }), { status: 200 }));
    },
  });

  const res = await handler(new Request("https://example.invalid/checkout", {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "yoco",
      obligationId: "22222222-2222-4222-8222-222222222222",
      amountZar: 1200.5,
      returnUrl: "https://catchybrowsbeautystudio.co.za/account",
      cancelUrl: "https://catchybrowsbeautystudio.co.za/account",
    }),
  }));

  assertEquals(res.status, 201, "yoco status");
  const body = await res.json();
  assertEquals(body.provider, "yoco");
  assertEquals(body.providerSessionReference, "ch_test_12345");
  assertEquals((capturedBody as Record<string, unknown> | null)?.amount, 120050);
  assertEquals((capturedBody as Record<string, unknown> | null)?.currency, "ZAR");

  // Live key in sandbox mode must fail closed
  envMap.CBBS_YOCO_SECRET_KEY = "sk_live_should_fail_in_sandbox";
  const badRes = await handler(new Request("https://example.invalid/checkout", {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "yoco",
      obligationId: "22222222-2222-4222-8222-222222222222",
      amountZar: 100,
      returnUrl: "https://catchybrowsbeautystudio.co.za/account",
      cancelUrl: "https://catchybrowsbeautystudio.co.za/account",
    }),
  }));
  assertEquals(badRes.status, 503, "live key rejected in sandbox mode");
});
