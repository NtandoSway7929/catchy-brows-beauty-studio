import { createHandler } from "./handler.ts";

function assertEquals(actual: unknown, expected: unknown, label = "") {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Assertion failed ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test("cbbs-lifecycle-maintenance requires bearer secret and runs inactivity + loyalty expiry RPCs", async () => {
  const secret = "l".repeat(40);
  const called: string[] = [];
  const handler = createHandler({
    env: (name) => name === "CBBS_LIFECYCLE_WORKER_SECRET" ? secret : "",
    rpc: (name) => {
      called.push(name);
      return Promise.resolve({ data: name === "cbbs_mark_inactive_customers" ? 3 : 2, error: null });
    },
  });

  const unauth = await handler(new Request("https://example.invalid/lifecycle", { method: "POST" }));
  assertEquals(unauth.status, 401, "unauthorized rejected");

  const ok = await handler(new Request("https://example.invalid/lifecycle", {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}` },
  }));
  assertEquals(ok.status, 200, "authorized runs");
  const body = await ok.json();
  assertEquals(body.customersMarkedInactive, 3);
  assertEquals(body.loyaltyRewardsExpired, 2);
  assertEquals(called.sort(), ["cbbs_expire_loyalty_rewards", "cbbs_mark_inactive_customers"]);
});
