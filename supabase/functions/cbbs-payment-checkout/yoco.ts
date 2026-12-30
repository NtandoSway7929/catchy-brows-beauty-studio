// Yoco Checkout API adapter (sandbox/test mode by default).
// Official API: POST https://payments.yoco.com/api/checkouts

export type YocoCheckoutInput = {
  attemptReference: string;
  obligationId: string;
  amountZar: number;
  successUrl: string;
  cancelUrl: string;
  failureUrl: string;
};

export type YocoCheckoutSession = {
  provider: "yoco";
  mode: "sandbox" | "live";
  checkoutUrl: string;
  providerSessionReference: string;
};

const YOCO_CHECKOUT_ENDPOINT = "https://payments.yoco.com/api/checkouts";
const TIMEOUT_MS = 12_000;

export async function createYocoCheckoutSession(
  env: (name: string) => string,
  input: YocoCheckoutInput,
  fetcher: typeof fetch = fetch,
): Promise<YocoCheckoutSession> {
  const mode = env("CBBS_YOCO_MODE").trim().toLowerCase() === "live" ? "live" : "sandbox";
  const secretKey = env("CBBS_YOCO_SECRET_KEY").trim();

  if (!secretKey) {
    throw new Error("yoco_credentials_not_configured");
  }
  if (mode === "sandbox" && !secretKey.startsWith("sk_test_")) {
    throw new Error("yoco_sandbox_requires_test_key");
  }
  if (mode === "live" && !secretKey.startsWith("sk_live_")) {
    throw new Error("yoco_live_requires_live_key");
  }

  const amountInCents = Math.round(input.amountZar * 100);
  if (!Number.isSafeInteger(amountInCents) || amountInCents <= 0) {
    throw new Error("invalid_checkout_amount");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetcher(YOCO_CHECKOUT_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": input.attemptReference,
      },
      body: JSON.stringify({
        amount: amountInCents,
        currency: "ZAR",
        successUrl: input.successUrl,
        cancelUrl: input.cancelUrl,
        failureUrl: input.failureUrl,
        externalId: input.attemptReference,
        metadata: {
          cbbs_attempt_reference: input.attemptReference,
          cbbs_obligation_id: input.obligationId,
        },
      }),
      signal: controller.signal,
    });
  } catch {
    throw new Error("yoco_provider_timeout");
  } finally {
    clearTimeout(timeout);
  }

  const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || !payload || typeof payload.id !== "string" || typeof payload.redirectUrl !== "string") {
    throw new Error("yoco_checkout_creation_failed");
  }

  return {
    provider: "yoco",
    mode,
    checkoutUrl: payload.redirectUrl,
    providerSessionReference: payload.id,
  };
}
