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

export class ProviderCheckoutError extends Error {
  readonly code: string;
  readonly definitive: boolean;

  constructor(code: string, definitive: boolean) {
    super(code);
    this.code = code;
    this.definitive = definitive;
  }
}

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
    throw new ProviderCheckoutError("yoco_credentials_not_configured", true);
  }
  if (mode === "sandbox" && !secretKey.startsWith("sk_test_")) {
    throw new ProviderCheckoutError("yoco_sandbox_requires_test_key", true);
  }
  if (mode === "live" && !secretKey.startsWith("sk_live_")) {
    throw new ProviderCheckoutError("yoco_live_requires_live_key", true);
  }

  const amountInCents = Math.round(input.amountZar * 100);
  if (!Number.isSafeInteger(amountInCents) || amountInCents <= 0) {
    throw new ProviderCheckoutError("invalid_checkout_amount", true);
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
    // Ambiguous network/timeout failure: Yoco may have received the request.
    throw new ProviderCheckoutError("yoco_provider_timeout", false);
  } finally {
    clearTimeout(timeout);
  }

  const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) {
    // 4xx (except 408/429) is a confirmed refusal before checkout creation.
    const isDefinitiveRefusal = response.status >= 400 && response.status < 500
      && response.status !== 408 && response.status !== 429;
    throw new ProviderCheckoutError(
      isDefinitiveRefusal ? "yoco_checkout_rejected" : "yoco_provider_unavailable",
      isDefinitiveRefusal,
    );
  }

  if (!payload || typeof payload.id !== "string" || typeof payload.redirectUrl !== "string") {
    // Provider returned 2xx with an unparseable response: treat as ambiguous, never auto-fail.
    throw new ProviderCheckoutError("yoco_checkout_malformed_response", false);
  }

  return {
    provider: "yoco",
    mode,
    checkoutUrl: payload.redirectUrl,
    providerSessionReference: payload.id,
  };
}
