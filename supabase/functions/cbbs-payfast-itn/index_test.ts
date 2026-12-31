import { buildPayFastSignature } from "../cbbs-payment-checkout/payfast.ts";
import { createHandler } from "./handler.ts";

function assertEquals(actual: unknown, expected: unknown, label = "") {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Assertion failed ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test("cbbs-payfast-itn verifies signature, server-side validate, and reconciles", async () => {
  const envMap: Record<string, string> = {
    CBBS_PAYFAST_MODE: "sandbox",
    CBBS_PAYFAST_MERCHANT_ID: "10000100",
    CBBS_PAYFAST_PASSPHRASE: "test-passphrase",
  };

  const pairs: Array<[string, string]> = [
    ["m_payment_id", "cbbs-payfast-attempt-1"],
    ["pf_payment_id", "pf-987654"],
    ["payment_status", "COMPLETE"],
    ["amount_gross", "450.00"],
    ["merchant_id", "10000100"],
  ];
  const sig = buildPayFastSignature(pairs, "test-passphrase");
  const form = new URLSearchParams([...pairs, ["signature", sig]]).toString();

  let rpcCalledWith: Record<string, unknown> | null = null;
  const handler = createHandler({
    env: (name) => envMap[name] ?? "",
    rpc: (_name, args) => {
      rpcCalledWith = args;
      return Promise.resolve({ data: { duplicate: false, reconciliation_status: "processed" }, error: null });
    },
    fetcher: () => Promise.resolve(new Response("VALID", { status: 200 })),
  });

  const okRes = await handler(new Request("https://example.invalid/itn", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  }));
  assertEquals(okRes.status, 200, "valid ITN");
  assertEquals((rpcCalledWith as Record<string, unknown> | null)?.p_provider_name, "payfast");
  assertEquals((rpcCalledWith as Record<string, unknown> | null)?.p_verified_amount, 450);

  // Tampered signature must be rejected
  const badForm = new URLSearchParams([...pairs, ["signature", "0".repeat(32)]]).toString();
  const badRes = await handler(new Request("https://example.invalid/itn", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: badForm,
  }));
  assertEquals(badRes.status, 401, "invalid signature rejected");

  // Failed server-side validation must be rejected
  const rejectHandler = createHandler({
    env: (name) => envMap[name] ?? "",
    rpc: () => Promise.resolve({ data: null, error: null }),
    fetcher: () => Promise.resolve(new Response("INVALID", { status: 200 })),
  });
  const invalidRes = await rejectHandler(new Request("https://example.invalid/itn", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  }));
  assertEquals(invalidRes.status, 401, "INVALID from PayFast rejected");
});
