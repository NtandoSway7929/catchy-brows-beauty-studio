import { createPayFastCheckoutSession } from "./payfast.ts";
import { createYocoCheckoutSession } from "./yoco.ts";

export type RpcName = "cbbs_create_payment_checkout_attempt";

export type RpcResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type CheckoutDependencies = {
  env: (name: string) => string;
  rpc: (name: RpcName, args: Record<string, unknown>) => Promise<RpcResult>;
  fetcher?: typeof fetch;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function secretMatches(candidate: string, expected: string): Promise<boolean> {
  if (!candidate || candidate.length > 512 || !expected) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(candidate)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const ab = new Uint8Array(a);
  const bb = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < bb.length; i += 1) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function createHandler(dependencies: CheckoutDependencies) {
  const fetcher = dependencies.fetcher ?? fetch;

  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return jsonResponse(405, { code: "method_not_allowed" });
    }

    const workerSecret = dependencies.env("CBBS_PAYMENT_WORKER_SECRET");
    if (workerSecret.length < 32) {
      return jsonResponse(503, { code: "payment_worker_secret_not_configured" });
    }

    const auth = request.headers.get("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!await secretMatches(token, workerSecret)) {
      return jsonResponse(401, { code: "unauthorized" });
    }

    let body: Record<string, unknown>;
    try {
      const parsed = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return jsonResponse(400, { code: "invalid_json" });
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return jsonResponse(400, { code: "invalid_json" });
    }

    const provider = typeof body.provider === "string" ? body.provider.trim().toLowerCase() : "";
    const obligationId = typeof body.obligationId === "string" ? body.obligationId.trim() : "";
    const amountZar = typeof body.amountZar === "number" ? body.amountZar : Number(body.amountZar);
    const itemName = typeof body.itemName === "string" && body.itemName.trim()
      ? body.itemName.trim()
      : "Catchy Brows Beauty Studio";
    const returnUrl = body.returnUrl;
    const cancelUrl = body.cancelUrl;
    const failureUrl = body.failureUrl ?? cancelUrl;
    const notifyUrl = body.notifyUrl;
    const customerEmail = typeof body.customerEmail === "string" ? body.customerEmail.trim() : null;

    if (provider !== "payfast" && provider !== "yoco") {
      return jsonResponse(400, { code: "unsupported_provider" });
    }
    if (!UUID_PATTERN.test(obligationId)) {
      return jsonResponse(400, { code: "invalid_obligation_id" });
    }
    if (!Number.isFinite(amountZar) || amountZar <= 0) {
      return jsonResponse(400, { code: "invalid_amount" });
    }
    if (!isHttpsUrl(returnUrl) || !isHttpsUrl(cancelUrl) || !isHttpsUrl(failureUrl)) {
      return jsonResponse(400, { code: "invalid_redirect_urls" });
    }
    if (provider === "payfast" && !isHttpsUrl(notifyUrl)) {
      return jsonResponse(400, { code: "invalid_notify_url" });
    }

    const attemptReference = `cbbs-${provider}-${crypto.randomUUID()}`;

    try {
      const session = provider === "payfast"
        ? createPayFastCheckoutSession(dependencies.env, {
          attemptReference,
          obligationId,
          amountZar,
          itemName,
          returnUrl,
          cancelUrl,
          notifyUrl: notifyUrl as string,
          customerEmail,
        })
        : await createYocoCheckoutSession(
          dependencies.env,
          {
            attemptReference,
            obligationId,
            amountZar,
            successUrl: returnUrl,
            cancelUrl,
            failureUrl,
          },
          fetcher,
        );

      const rpcResult = await dependencies.rpc("cbbs_create_payment_checkout_attempt", {
        p_obligation_id: obligationId,
        p_provider_name: provider,
        p_amount: Number(amountZar.toFixed(2)),
        p_attempt_reference: attemptReference,
        p_provider_session_reference: session.providerSessionReference,
      });

      if (rpcResult.error) {
        return jsonResponse(422, {
          code: "checkout_persistence_failed",
          message: rpcResult.error.message ?? "Could not record checkout attempt.",
        });
      }

      return jsonResponse(201, {
        ...session,
        attemptReference,
        ledger: rpcResult.data,
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "checkout_failed";
      const status = code.includes("not_configured") || code.includes("requires_") ? 503 : 502;
      return jsonResponse(status, { code });
    }
  };
}
