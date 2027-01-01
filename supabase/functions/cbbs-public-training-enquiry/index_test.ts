import { createHandler } from "./handler.ts";

function assertEquals(actual: unknown, expected: unknown, label = "") {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Assertion failed ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test("cbbs-public-training-enquiry validates origin, EU region, Turnstile, rate limit, and submits", async () => {
  const envMap: Record<string, string> = {
    CBBS_ALLOWED_ORIGIN: "https://catchybrowsbeautystudio.co.za",
    CBBS_TURNSTILE_SECRET_KEY: "turnstile-test-secret",
    CBBS_INTAKE_RATE_LIMIT_SALT: "r".repeat(40),
    SB_REGION: "eu-west-1",
  };

  const handler = createHandler({
    env: (name) => envMap[name] ?? "",
    rpc: (name) => {
      if (name === "cbbs_allow_public_training_enquiry") {
        return Promise.resolve({ data: true, error: null });
      }
      return Promise.resolve({ data: "44444444-4444-4444-8444-444444444444", error: null });
    },
    fetcher: () => Promise.resolve(new Response(JSON.stringify({
      success: true,
      action: "cbbs_training_enquiry",
      hostname: "catchybrowsbeautystudio.co.za",
    }), { status: 200 })),
  });

  const payload = {
    turnstileToken: "valid-token",
    request: {
      fullName: "Thandi Nkosi",
      contact: "thandi@example.invalid",
      trainingInterest: "Microblading & Ombre Brows Masterclass",
      preferredDate: "2027-02-15",
      customerMessage: "Interested in starter kit details.",
      idempotencyKey: "55555555-5555-4555-8555-555555555555",
    },
  };

  const res = await handler(new Request("https://example.invalid/training", {
    method: "POST",
    headers: {
      Origin: "https://catchybrowsbeautystudio.co.za",
      "cf-connecting-ip": "196.25.1.1",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  }));
  assertEquals(res.status, 201, "valid submission");
  const body = await res.json();
  assertEquals(body.trainingEnquiryId, "44444444-4444-4444-8444-444444444444");

  // Wrong origin rejected
  const badOrigin = await handler(new Request("https://example.invalid/training", {
    method: "POST",
    headers: { Origin: "https://evil.invalid", "cf-connecting-ip": "196.25.1.1" },
    body: JSON.stringify(payload),
  }));
  assertEquals(badOrigin.status, 403, "bad origin rejected");

  // Non-EU region fails closed
  envMap.SB_REGION = "us-east-1";
  const badRegion = await handler(new Request("https://example.invalid/training", {
    method: "POST",
    headers: { Origin: "https://catchybrowsbeautystudio.co.za", "cf-connecting-ip": "196.25.1.1" },
    body: JSON.stringify(payload),
  }));
  assertEquals(badRegion.status, 503, "non-EU region rejected");
});


Deno.test("uses shared CBBS intake secrets as a fallback with training-specific rate-limit scope", async () => {
  const envMap: Record<string, string> = {
    CBBS_ALLOWED_ORIGIN: "https://catchybrowsbeautystudio.co.za",
    TURNSTILE_SECRET_KEY: "shared-turnstile-test-secret",
    CBBS_RATE_LIMIT_HMAC_SECRET: "s".repeat(40),
    SB_REGION: "eu-west-1",
  };
  let siteverifySecret = "";

  const handler = createHandler({
    env: (name) => envMap[name] ?? "",
    rpc: (name) => Promise.resolve({ data: name === "cbbs_allow_public_training_enquiry" ? true : "44444444-4444-4444-8444-444444444444", error: null }),
    fetcher: (_input, init) => {
      const params = new URLSearchParams(String(init?.body ?? ""));
      siteverifySecret = params.get("secret") ?? "";
      return Promise.resolve(new Response(JSON.stringify({
        success: true,
        action: "cbbs_training_enquiry",
        hostname: "catchybrowsbeautystudio.co.za",
      }), { status: 200 }));
    },
  });

  const response = await handler(new Request("https://example.invalid/training", {
    method: "POST",
    headers: {
      Origin: "https://catchybrowsbeautystudio.co.za",
      "cf-connecting-ip": "196.25.1.2",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      turnstileToken: "valid-token",
      request: {
        fullName: "Thandi Nkosi",
        contact: "thandi@example.invalid",
        trainingInterest: "Nail technology",
        preferredDate: null,
        customerMessage: null,
        idempotencyKey: "55555555-5555-4555-8555-555555555555",
      },
    }),
  }));

  assertEquals(response.status, 201, "shared secret fallback");
  assertEquals(siteverifySecret, "shared-turnstile-test-secret", "shared Turnstile secret");
});
