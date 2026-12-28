import { createHandler, type RpcResult, type SummaryPeriod } from "./handler.ts";

const workerSecret = "cbbs-owner-summary-test-secret-with-at-least-32-chars";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function harness(options: {
  secret?: string;
  result?: unknown;
  rpcError?: boolean;
} = {}) {
  const calls: Array<{ name: string; args: { p_period: SummaryPeriod } }> = [];
  const handler = createHandler({
    env: (name) => name === "CBBS_OWNER_SUMMARY_WORKER_SECRET"
      ? options.secret ?? workerSecret
      : "",
    rpc: async (name, args): Promise<RpcResult> => {
      calls.push({ name, args });
      return options.rpcError
        ? { data: null, error: { message: "private database details must not be returned" } }
        : {
          data: options.result ?? {
            period: args.p_period,
            period_start_local: "2026-12-28",
            generated_at_local: "2026-12-28 20:00",
            created: true,
          },
          error: null,
        };
    },
  });

  const request = (period: string, method = "POST", secret = workerSecret, rawBody?: string) =>
    new Request("https://cbbs.example.invalid/owner-summary", {
      method,
      headers: {
        ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
        "Content-Type": "application/json",
      },
      body: method === "POST" ? rawBody ?? JSON.stringify({ period }) : undefined,
    });

  return { handler, request, calls };
}

Deno.test("rejects non-POST methods before database access", async () => {
  const test = harness();
  const response = await test.handler(test.request("daily", "GET"));
  assert(response.status === 405, "Non-POST request was accepted");
  assert(test.calls.length === 0, "Non-POST request reached the database");
});

Deno.test("fails closed when the worker secret is missing", async () => {
  const test = harness({ secret: "" });
  const response = await test.handler(test.request("daily"));
  assert(response.status === 503, "Missing worker secret did not disable the endpoint");
  assert(test.calls.length === 0, "Unconfigured endpoint reached the database");
});

Deno.test("rejects an incorrect bearer secret", async () => {
  const test = harness();
  const response = await test.handler(test.request("daily", "POST", "incorrect-secret"));
  assert(response.status === 401, "Incorrect worker secret was accepted");
  assert(test.calls.length === 0, "Unauthorised request reached the database");
});

Deno.test("rejects malformed JSON and unsupported summary periods", async () => {
  const test = harness();
  const malformed = await test.handler(test.request("daily", "POST", workerSecret, "{"));
  assert(malformed.status === 400, "Malformed JSON was not rejected");
  const invalid = await test.handler(test.request("monthly"));
  assert(invalid.status === 422, "Unsupported summary period was not rejected");
  assert(test.calls.length === 0, "Invalid request reached the database");
});

Deno.test("queues an authorised daily or weekly summary and returns aggregate metadata only", async () => {
  for (const period of ["daily", "weekly"] as const) {
    const test = harness();
    const response = await test.handler(test.request(period));
    const body = await response.json();
    assert(response.status === 200, `Valid ${period} summary request failed`);
    assert(body.status === "processed" && body.period === period, `Wrong result for ${period}`);
    assert(body.created === true, `New ${period} summary was not recorded`);
    assert(body.period_start_local === "2026-12-28", "Johannesburg period start was lost");
    assert(test.calls.length === 1, "Summary RPC was not called exactly once");
    assert(test.calls[0].name === "cbbs_enqueue_owner_operational_summary", "Unexpected RPC was called");
    assert(test.calls[0].args.p_period === period, "The requested summary period was changed");
    assert(!("payload" in body) && !("customer_name" in body), "Summary endpoint returned private database content");
  }
});

Deno.test("surfaces an idempotent replay without creating a duplicate", async () => {
  const test = harness({
    result: {
      period: "daily",
      period_start_local: "2026-12-28",
      generated_at_local: "2026-12-28 20:00",
      created: false,
    },
  });
  const response = await test.handler(test.request("daily"));
  const body = await response.json();
  assert(response.status === 200 && body.created === false, "Duplicate run was not reported as idempotent");
});

Deno.test("does not leak database errors or accept malformed RPC results", async () => {
  const failed = harness({ rpcError: true });
  const failedResponse = await failed.handler(failed.request("weekly"));
  const failedBody = await failedResponse.json();
  assert(failedResponse.status === 503, "Database failure did not fail closed");
  assert(!JSON.stringify(failedBody).includes("private database details"), "Database internals leaked in the HTTP response");

  const malformed = harness({ result: { period: "weekly", created: "true" } });
  const malformedResponse = await malformed.handler(malformed.request("weekly"));
  assert(malformedResponse.status === 502, "Malformed database result was accepted");
});
