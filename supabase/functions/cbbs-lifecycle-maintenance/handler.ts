// Scheduled lifecycle maintenance worker:
// 1. Marks customers inactive after 6 months of inactivity (never deletes records).
// 2. Expires earned loyalty rewards older than 12 months via offsetting ledger entries.
// 3. Deletes private appointment reference images queued when appointments become Completed.

export type RpcName =
  | "cbbs_mark_inactive_customers"
  | "cbbs_expire_loyalty_rewards";

export type RpcResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type ReferenceImageCleanupResult = {
  deleted: number;
  failed: number;
};

export type LifecycleDependencies = {
  env: (name: string) => string;
  rpc: (name: RpcName, args: Record<string, unknown>) => Promise<RpcResult>;
  cleanupReferenceImages: () => Promise<ReferenceImageCleanupResult>;
};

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

export function createHandler(dependencies: LifecycleDependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return jsonResponse(405, { code: "method_not_allowed" });
    }

    const workerSecret = dependencies.env("CBBS_LIFECYCLE_WORKER_SECRET");
    if (workerSecret.length < 32) {
      return jsonResponse(503, { code: "lifecycle_secret_not_configured" });
    }

    const auth = request.headers.get("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!await secretMatches(token, workerSecret)) {
      return jsonResponse(401, { code: "unauthorized" });
    }

    const [inactivityRes, loyaltyRes] = await Promise.all([
      dependencies.rpc("cbbs_mark_inactive_customers", {}),
      dependencies.rpc("cbbs_expire_loyalty_rewards", {}),
    ]);

    if (inactivityRes.error || loyaltyRes.error) {
      return jsonResponse(500, {
        code: "lifecycle_maintenance_failed",
        inactivityError: inactivityRes.error?.code ?? null,
        loyaltyError: loyaltyRes.error?.code ?? null,
      });
    }

    let referenceImageCleanup: ReferenceImageCleanupResult;
    try {
      referenceImageCleanup = await dependencies.cleanupReferenceImages();
    } catch {
      return jsonResponse(500, { code: "reference_image_cleanup_failed" });
    }

    return jsonResponse(referenceImageCleanup.failed > 0 ? 207 : 200, {
      ok: referenceImageCleanup.failed === 0,
      customersMarkedInactive: Number(inactivityRes.data ?? 0),
      loyaltyRewardsExpired: Number(loyaltyRes.data ?? 0),
      referenceImagesDeleted: referenceImageCleanup.deleted,
      referenceImagesPendingRetry: referenceImageCleanup.failed,
    });
  };
}
