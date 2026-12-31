export type SummaryPeriod = "daily" | "weekly";

export type RpcResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type SummarySchedulerDependencies = {
  env: (name: string) => string;
  rpc: (name: "cbbs_enqueue_owner_operational_summary", args: { p_period: SummaryPeriod }) => Promise<RpcResult>;
};

type SummaryRpcPayload = {
  period: SummaryPeriod;
  period_start_local: string;
  generated_at_local: string;
  created: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function secretMatches(candidate: string, expected: string): Promise<boolean> {
  if (!candidate || candidate.length > 512 || !expected) return false;
  const encoder = new TextEncoder();
  const [candidateHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(candidate)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(candidateHash);
  const right = new Uint8Array(expectedHash);
  let difference = 0;
  for (let index = 0; index < right.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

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

function parseSummary(value: unknown, expectedPeriod: SummaryPeriod): SummaryRpcPayload | null {
  if (!isRecord(value)) return null;
  if (value.period !== expectedPeriod || typeof value.created !== "boolean") return null;
  if (typeof value.period_start_local !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.period_start_local)) return null;
  if (typeof value.generated_at_local !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value.generated_at_local)) return null;
  return {
    period: expectedPeriod,
    period_start_local: value.period_start_local,
    generated_at_local: value.generated_at_local,
    created: value.created,
  };
}

export function createHandler(dependencies: SummarySchedulerDependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") return jsonResponse(405, { code: "method_not_allowed" });

    const configuredSecret = dependencies.env("CBBS_OWNER_SUMMARY_WORKER_SECRET");
    if (configuredSecret.length < 32) {
      return jsonResponse(503, { code: "summary_worker_secret_not_configured" });
    }

    const authorization = request.headers.get("authorization") ?? "";
    const suppliedSecret = authorization.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : "";
    if (!await secretMatches(suppliedSecret, configuredSecret)) {
      return jsonResponse(401, { code: "unauthorized" });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(400, { code: "invalid_json" });
    }
    if (!isRecord(body) || (body.period !== "daily" && body.period !== "weekly")) {
      return jsonResponse(422, { code: "invalid_summary_period" });
    }

    let result: RpcResult;
    try {
      result = await dependencies.rpc("cbbs_enqueue_owner_operational_summary", {
        p_period: body.period,
      });
    } catch {
      return jsonResponse(503, { code: "summary_enqueue_unavailable" });
    }
    if (result.error) return jsonResponse(503, { code: "summary_enqueue_unavailable" });

    const summary = parseSummary(result.data, body.period);
    if (!summary) return jsonResponse(502, { code: "invalid_summary_enqueue_response" });

    return jsonResponse(200, {
      status: "processed",
      period: summary.period,
      period_start_local: summary.period_start_local,
      generated_at_local: summary.generated_at_local,
      created: summary.created,
    });
  };
}
