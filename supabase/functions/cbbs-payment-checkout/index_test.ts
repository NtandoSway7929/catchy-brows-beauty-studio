import { createHandler, type RpcName } from "./handler.ts";
import { buildPayFastSignature, md5Hex } from "./payfast.ts";

function assertEquals(actual: unknown, expected: unknown, label = "") {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Assertion failed ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const SECRET = "s".repeat(40);
const OBLIGATION_ID = "22222222-2222-4222-8222-222222222222";

Deno.test("md5Hex matches RFC 1321 test vectors", () => {
  assertEquals(md5Hex(""), "d41d8cd98f00b204e9800998ecf8427e", "empty");
  assertEquals(md5Hex("abc"), "900150983cd24fb0d6963f7d28e17f72", "abc");
  assertEquals(md5Hex("message digest"), "f96b697d7cb7938d525a2f31aaf161d0", "message digest");
});

Deno.test("reservation failure prevents calling PayFast or Yoco", async () => {
  let providerCalled = false;
  const handler = createHandler({
    env: (name) => ({
      CBBS_PAYMENT_WORKER_SECRET: SECRET,
      CBBS_YOCO_MODE: "sandbox",
      CBBS_YOCO_SECRET_KEY: "sk_test_dummy",
    }[name] ?? ""),
    rpc: (name) => {
      assertEquals(name, "cbbs_reserve_payment_checkout_attempt", "only reserve called");
      return Promise.resolve({ data: null, error: { code: "23514", message: "Checkout amount exceeds outstanding obligation balance" } });
    },
    fetcher: () => {
      providerCalled = true;
      return Promise.resolve(new Response("{}", { status: 200 }));
    },
  });

  const res = await handler(new Request("https://example.invalid/checkout", {
    method: "POST",
    headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "yoco",
      obligationId: OBLIGATION_ID,
      amountZar: 9999,
      returnUrl: "https://catchybrowsbeautystudio.co.za/account",
      cancelUrl: "https://catchybrowsbeautystudio.co.za/account",
    }),
  }));

  assertEquals(res.status, 422, "reservation failed status");
  assertEquals(providerCalled, false, "provider must not be called");
});

Deno.test("conflicting reservation reference returns 409 and does not call provider", async () => {
  let providerCalled = false;
  const handler = createHandler({
    env: (name) => ({
      CBBS_PAYMENT_WORKER_SECRET: SECRET,
      CBBS_YOCO_MODE: "sandbox",
      CBBS_YOCO_SECRET_KEY: "sk_test_dummy",
    }[name] ?? ""),
    rpc: () => Promise.resolve({
      data: null,
      error: { code: "23514", message: "Attempt reference already exists with conflicting obligation, provider or amount" },
    }),
    fetcher: () => {
      providerCalled = true;
      return Promise.resolve(new Response("{}", { status: 200 }));
    },
  });

  const res = await handler(new Request("https://example.invalid/checkout", {
    method: "POST",
    headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "yoco",
      obligationId: OBLIGATION_ID,
      amountZar: 500,
      attemptReference: "cbbs-yoco-reused-ref",
      returnUrl: "https://catchybrowsbeautystudio.co.za/account",
      cancelUrl: "https://catchybrowsbeautystudio.co.za/account",
    }),
  }));

  assertEquals(res.status, 409, "conflict status");
  assertEquals(providerCalled, false, "provider not called on conflict");
});

Deno.test("PayFast checkout reserves first, signs, and attaches session", async () => {
  const rpcCalls: RpcName[] = [];
  const envMap: Record<string, string> = {
    CBBS_PAYMENT_WORKER_SECRET: SECRET,
    CBBS_PAYFAST_MODE: "sandbox",
    CBBS_PAYFAST_MERCHANT_ID: "10000100",
    CBBS_PAYFAST_MERCHANT_KEY: "46f0cd694581a",
    CBBS_PAYFAST_PASSPHRASE: "jt7NOE43FZPn",
  };
  const handler = createHandler({
    env: (name) => envMap[name] ?? "",
    rpc: (name) => {
      rpcCalls.push(name);
      return Promise.resolve({ data: { checkout_attempt_id: "11111111-1111-4111-8111-111111111111" }, error: null });
    },
  });

  const res = await handler(new Request("https://example.invalid/checkout", {
    method: "POST",
    headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "payfast",
      obligationId: OBLIGATION_ID,
      amountZar: 450,
      itemName: "Combination Brows Deposit",
      returnUrl: "https://catchybrowsbeautystudio.co.za/account",
      cancelUrl: "https://catchybrowsbeautystudio.co.za/account",
      notifyUrl: "https://bvqelwkeoqfzdacaoerp.supabase.co/functions/v1/cbbs-payfast-itn",
    }),
  }));

  assertEquals(res.status, 201, "status");
  assertEquals(rpcCalls, [
    "cbbs_reserve_payment_checkout_attempt",
    "cbbs_attach_payment_checkout_session",
  ], "reserve then attach order");
  const body = await res.json();
  assertEquals(body.provider, "payfast");
  assertEquals(body.mode, "sandbox");
  assertEquals(body.checkoutUrl, "https://sandbox.payfast.co.za/eng/process");
  const recomputed = buildPayFastSignature(
    Object.entries(body.formFields as Record<string, string>),
    "jt7NOE43FZPn",
  );
  assertEquals(body.formFields.signature, recomputed, "signature roundtrip");
});

Deno.test("Yoco checkout reserves, calls Yoco with Idempotency-Key, and attaches session", async () => {
  const rpcCalls: Array<{ name: RpcName; args: Record<string, unknown> }> = [];
  let capturedIdempotencyKey = "";
  const envMap: Record<string, string> = {
    CBBS_PAYMENT_WORKER_SECRET: SECRET,
    CBBS_YOCO_MODE: "sandbox",
    CBBS_YOCO_SECRET_KEY: "sk_test_cbbs_dummy_key_for_unit_tests",
  };
  const handler = createHandler({
    env: (name) => envMap[name] ?? "",
    rpc: (name, args) => {
      rpcCalls.push({ name, args });
      return Promise.resolve({ data: { checkout_attempt_id: "33333333-3333-4333-8333-333333333333" }, error: null });
    },
    fetcher: (_input, init) => {
      capturedIdempotencyKey = (init?.headers as Record<string, string>)["Idempotency-Key"] ?? "";
      return Promise.resolve(new Response(JSON.stringify({
        id: "ch_test_12345",
        redirectUrl: "https://c.yoco.com/checkout/ch_test_12345",
      }), { status: 200 }));
    },
  });

  const res = await handler(new Request("https://example.invalid/checkout", {
    method: "POST",
    headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "yoco",
      obligationId: OBLIGATION_ID,
      amountZar: 1200.5,
      attemptReference: "cbbs-yoco-retry-key-1",
      returnUrl: "https://catchybrowsbeautystudio.co.za/account",
      cancelUrl: "https://catchybrowsbeautystudio.co.za/account",
    }),
  }));

  assertEquals(res.status, 201, "yoco status");
  assertEquals(capturedIdempotencyKey, "cbbs-yoco-retry-key-1", "idempotency key reused");
  assertEquals(rpcCalls.map((c) => c.name), [
    "cbbs_reserve_payment_checkout_attempt",
    "cbbs_attach_payment_checkout_session",
  ]);
  assertEquals(rpcCalls[1].args.p_provider_session_reference, "ch_test_12345");
});

Deno.test("definitive provider failure closes reservation via cbbs_fail_payment_checkout_reservation", async () => {
  const rpcCalls: RpcName[] = [];
  const handler = createHandler({
    env: (name) => ({
      CBBS_PAYMENT_WORKER_SECRET: SECRET,
      CBBS_YOCO_MODE: "sandbox",
      CBBS_YOCO_SECRET_KEY: "sk_test_dummy",
    }[name] ?? ""),
    rpc: (name) => {
      rpcCalls.push(name);
      return Promise.resolve({ data: { status: "ok" }, error: null });
    },
    fetcher: () => Promise.resolve(new Response(JSON.stringify({ message: "bad request" }), { status: 400 })),
  });

  const res = await handler(new Request("https://example.invalid/checkout", {
    method: "POST",
    headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "yoco",
      obligationId: OBLIGATION_ID,
      amountZar: 100,
      returnUrl: "https://catchybrowsbeautystudio.co.za/account",
      cancelUrl: "https://catchybrowsbeautystudio.co.za/account",
    }),
  }));

  assertEquals(res.status, 502, "definitive refusal status");
  assertEquals(rpcCalls, [
    "cbbs_reserve_payment_checkout_attempt",
    "cbbs_fail_payment_checkout_reservation",
  ], "reservation closed cleanly");
});

Deno.test("provider timeout preserves reservation for safe retry and does not mark failed", async () => {
  const rpcCalls: RpcName[] = [];
  const handler = createHandler({
    env: (name) => ({
      CBBS_PAYMENT_WORKER_SECRET: SECRET,
      CBBS_YOCO_MODE: "sandbox",
      CBBS_YOCO_SECRET_KEY: "sk_test_dummy",
    }[name] ?? ""),
    rpc: (name) => {
      rpcCalls.push(name);
      return Promise.resolve({ data: { status: "created" }, error: null });
    },
    fetcher: () => Promise.reject(new Error("network timeout")),
  });

  const res = await handler(new Request("https://example.invalid/checkout", {
    method: "POST",
    headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "yoco",
      obligationId: OBLIGATION_ID,
      amountZar: 300,
      attemptReference: "cbbs-yoco-timeout-1",
      returnUrl: "https://catchybrowsbeautystudio.co.za/account",
      cancelUrl: "https://catchybrowsbeautystudio.co.za/account",
    }),
  }));

  assertEquals(res.status, 504, "ambiguous timeout status");
  assertEquals(rpcCalls, ["cbbs_reserve_payment_checkout_attempt"], "must NOT auto-fail reservation");
  const body = await res.json();
  assertEquals(body.recoverable, true);
  assertEquals(body.attemptReference, "cbbs-yoco-timeout-1");
});

Deno.test("session attachment failure does not silently return a payable checkout URL", async () => {
  const handler = createHandler({
    env: (name) => ({
      CBBS_PAYMENT_WORKER_SECRET: SECRET,
      CBBS_YOCO_MODE: "sandbox",
      CBBS_YOCO_SECRET_KEY: "sk_test_dummy",
    }[name] ?? ""),
    rpc: (name) => {
      if (name === "cbbs_attach_payment_checkout_session") {
        return Promise.resolve({ data: null, error: { code: "57014", message: "db write timeout" } });
      }
      return Promise.resolve({ data: { status: "created" }, error: null });
    },
    fetcher: () => Promise.resolve(new Response(JSON.stringify({
      id: "ch_test_unattached",
      redirectUrl: "https://c.yoco.com/checkout/ch_test_unattached",
    }), { status: 200 })),
  });

  const res = await handler(new Request("https://example.invalid/checkout", {
    method: "POST",
    headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "yoco",
      obligationId: OBLIGATION_ID,
      amountZar: 250,
      returnUrl: "https://catchybrowsbeautystudio.co.za/account",
      cancelUrl: "https://catchybrowsbeautystudio.co.za/account",
    }),
  }));

  assertEquals(res.status, 502, "attachment failure status");
  const body = await res.json();
  assertEquals(body.code, "session_attachment_failed");
  assertEquals(body.checkoutUrl, undefined, "no untracked checkout URL returned");
  assertEquals(body.recoverable, true);
});
