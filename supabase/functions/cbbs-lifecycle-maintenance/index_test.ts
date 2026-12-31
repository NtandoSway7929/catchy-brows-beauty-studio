import { createHandler } from "./handler.ts";

function assertEquals(actual: unknown, expected: unknown, label = "") {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Assertion failed ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const secret = "l".repeat(40);
const authorizedRequest = () => new Request("https://example.invalid/lifecycle", {
  method: "POST",
  headers: { Authorization: `Bearer ${secret}` },
});

Deno.test("cbbs-lifecycle-maintenance authenticates and runs all lifecycle work", async () => {
  const called: string[] = [];
  let cleanupCalls = 0;
  const handler = createHandler({
    env: (name) => name === "CBBS_LIFECYCLE_WORKER_SECRET" ? secret : "",
    rpc: (name) => {
      called.push(name);
      return Promise.resolve({ data: name === "cbbs_mark_inactive_customers" ? 3 : 2, error: null });
    },
    cleanupReferenceImages: () => {
      cleanupCalls += 1;
      return Promise.resolve({ deleted: 4, failed: 0 });
    },
  });

  const unauth = await handler(new Request("https://example.invalid/lifecycle", { method: "POST" }));
  assertEquals(unauth.status, 401, "unauthorized rejected");
  assertEquals(cleanupCalls, 0, "unauthorized request cannot trigger cleanup");

  const ok = await handler(authorizedRequest());
  assertEquals(ok.status, 200, "authorized maintenance runs");
  const body = await ok.json();
  assertEquals(body.customersMarkedInactive, 3);
  assertEquals(body.loyaltyRewardsExpired, 2);
  assertEquals(body.referenceImagesDeleted, 4);
  assertEquals(body.referenceImagesPendingRetry, 0);
  assertEquals(called.sort(), ["cbbs_expire_loyalty_rewards", "cbbs_mark_inactive_customers"]);
  assertEquals(cleanupCalls, 1);
});

Deno.test("cbbs-lifecycle-maintenance reports retryable image cleanup failures", async () => {
  const handler = createHandler({
    env: () => secret,
    rpc: () => Promise.resolve({ data: 0, error: null }),
    cleanupReferenceImages: () => Promise.resolve({ deleted: 2, failed: 1 }),
  });

  const response = await handler(authorizedRequest());
  assertEquals(response.status, 207, "partial cleanup is not reported as full success");
  const body = await response.json();
  assertEquals(body.ok, false);
  assertEquals(body.referenceImagesDeleted, 2);
  assertEquals(body.referenceImagesPendingRetry, 1);
});

Deno.test("cbbs-lifecycle-maintenance fails closed when the cleanup queue cannot be read", async () => {
  const handler = createHandler({
    env: () => secret,
    rpc: () => Promise.resolve({ data: 0, error: null }),
    cleanupReferenceImages: () => Promise.reject(new Error("private storage path must not be returned")),
  });

  const response = await handler(authorizedRequest());
  assertEquals(response.status, 500);
  const body = await response.json();
  assertEquals(body.code, "reference_image_cleanup_failed");
  assertEquals(JSON.stringify(body).includes("private storage path"), false);
});
