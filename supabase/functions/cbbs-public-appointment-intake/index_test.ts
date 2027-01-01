import { createHandler, type IntakeDependencies, type RpcName, type RpcResult } from "./handler.ts";

const allowedOrigin = "https://catchybrowsbeautystudio.co.za";
const expectedHostname = "catchybrowsbeautystudio.co.za";
const supabaseServerSecret = "test-supabase-server-secret-key-with-at-least-32-characters";
const appointmentId = "8c69b02f-1c18-4d74-9a8c-3f1d9a61b3c0";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function validBody() {
  return {
    turnstileToken: "test-turnstile-token",
    request: {
      fullName: "Test Customer",
      contact: "test.customer@example.invalid",
      requestedStartAt: "2027-01-10T10:00:00.000Z",
      locationType: "studio",
      address: null,
      customerMessage: "Test request",
      serviceSlugs: ["classic-manicure"],
      idempotencyKey: "8c69b02f-1c18-4d74-9a8c-3f1d9a61b3c0",
    },
  };
}

function harness(options: {
  origin?: string;
  region?: string;
  ip?: string | null;
  rateAllowed?: boolean;
  challengeSuccess?: boolean;
  hostname?: string;
  action?: string;
  forwardedIp?: string;
  duplicateImage?: boolean;
  uploadFails?: boolean;
  turnstileSecret?: string;
  supabaseSecret?: string | null;
} = {}) {
  const events: string[] = [];
  const dependencies: IntakeDependencies = {
    env: (name) => ({
      SB_REGION: options.region ?? "eu-west-1",
      TURNSTILE_SECRET_KEY: options.turnstileSecret ?? "test-secret",
      SUPABASE_SECRET_KEYS: options.supabaseSecret === null
        ? ""
        : JSON.stringify({ default: options.supabaseSecret ?? supabaseServerSecret }),
    }[name] ?? ""),
    rpc: async (name: RpcName, _args: Record<string, unknown>): Promise<RpcResult> => {
      events.push("rpc:" + name);
      if (name === "cbbs_allow_public_appointment_intake") {
        return { data: options.rateAllowed ?? true, error: null };
      }
      return { data: appointmentId, error: null };
    },
    reserveImage: async (_appointmentId, _objectPath, _contentType, _sizeBytes) => {
      events.push("reserve-image");
      return options.duplicateImage
        ? { inserted: false, error: { code: "23505", message: "already attached" } }
        : { inserted: true, error: null };
    },
    uploadImage: async (_objectPath, _bytes, _contentType) => {
      events.push("upload-image");
      return { error: options.uploadFails ? { message: "storage unavailable" } : null };
    },
    markImageReady: async (_appointmentId) => {
      events.push("mark-image-ready");
      return { error: null };
    },
    deleteImage: async (_objectPath) => {
      events.push("delete-image");
      return { error: null };
    },
    deleteImageMetadata: async (_appointmentId) => {
      events.push("delete-image-metadata");
      return { error: null };
    },
    fetcher: async (input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
      events.push(String(input));
      return new Response(JSON.stringify({
        success: options.challengeSuccess ?? true,
        hostname: options.hostname ?? expectedHostname,
        action: options.action ?? "cbbs_appointment_request",
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  };

  const handler = createHandler(dependencies);
  const request = (body: unknown = validBody(), method = "POST") => {
    const headers = new Headers({
      Origin: options.origin ?? allowedOrigin,
      "Content-Type": "application/json",
    });
    if (options.ip !== null) headers.set("cf-connecting-ip", options.ip ?? "192.0.2.10");
    if (options.forwardedIp) headers.set("x-forwarded-for", options.forwardedIp);
    return new Request("https://cbbs-test.functions.supabase.co/cbbs-public-appointment-intake", {
      method,
      headers,
      body: method === "POST" ? JSON.stringify(body) : undefined,
    });
  };
  const requestWithImage = (bytes: number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], type = "image/png") => {
    const form = new FormData();
    form.set("turnstileToken", "test-turnstile-token");
    form.set("request", JSON.stringify(validBody().request));
    form.set("referenceImage", new File([new Uint8Array(bytes)], "reference.png", { type }));
    return new Request("https://cbbs-test.functions.supabase.co/cbbs-public-appointment-intake", {
      method: "POST",
      headers: { Origin: allowedOrigin, "cf-connecting-ip": "192.0.2.10" },
      body: form,
    });
  };
  return { handler, request, requestWithImage, events };
}

Deno.test("rejects business processing outside the configured EU region", async () => {
  const test = harness({ region: "us-east-1" });
  const response = await test.handler(test.request());
  assert(response.status === 503, "Non-EU Function execution was not rejected");
  assert(test.events.length === 0, "A non-EU invocation reached Turnstile or the database");
});

Deno.test("rejects the retired GitHub Pages origin and unrelated websites", async () => {
  for (const origin of [
    "https://ntandosway7929.github.io",
    "https://attacker.example",
    "https://catchybrowsbeautystudio.co.za.attacker.example",
  ]) {
    const test = harness({ origin });
    const response = await test.handler(test.request());
    assert(response.status === 403, `Unexpected origin was accepted: ${origin}`);
    assert(test.events.length === 0, `Rejected origin reached a downstream service: ${origin}`);
  }
});

Deno.test("answers the canonical production-origin preflight without calling services", async () => {
  const test = harness();
  const response = await test.handler(test.request(undefined, "OPTIONS"));
  assert(response.status === 204, "Preflight did not return 204");
  assert(response.headers.get("Access-Control-Allow-Origin") === allowedOrigin, "Wrong CORS origin");
  assert(test.events.length === 0, "Preflight called a downstream service");
});

Deno.test("fails closed when the Turnstile verification secret is missing", async () => {
  const test = harness({ turnstileSecret: "" });
  const response = await test.handler(test.request());
  assert(response.status === 503, "Missing Turnstile secret did not fail closed");
  assert(test.events.length === 0, "Missing Turnstile secret reached a downstream service");
});

Deno.test("fails closed when the Supabase server-only key is unavailable", async () => {
  const test = harness({ supabaseSecret: null });
  const response = await test.handler(test.request());
  assert(response.status === 503, "Missing Supabase server key did not fail closed");
  assert(test.events.length === 0, "Missing Supabase server key reached a downstream service");
});

Deno.test("fails closed when the trusted edge IP header is absent", async () => {
  const test = harness({ ip: null, forwardedIp: "198.51.100.99" });
  const response = await test.handler(test.request());
  assert(response.status === 503, "Missing Cloudflare client IP did not fail closed");
  assert(test.events.length === 0, "Untrusted forwarded IP header was accepted");
});

Deno.test("enforces the database rate limit after Turnstile verification", async () => {
  const test = harness({ rateAllowed: false });
  const response = await test.handler(test.request());
  assert(response.status === 429, "Rate-limited request was not rejected");
  assert(response.headers.get("Retry-After") === "3600", "Retry-After was not supplied");
  assert(
    test.events.length === 2
      && test.events[0] === "https://challenges.cloudflare.com/turnstile/v0/siteverify"
      && test.events[1] === "rpc:cbbs_allow_public_appointment_intake",
    "A fake-token request reached the database limiter or appointment insert",
  );
});

Deno.test("rejects a failed Turnstile token before appointment creation", async () => {
  const test = harness({ challengeSuccess: false });
  const response = await test.handler(test.request());
  assert(response.status === 403, "Invalid Turnstile token was accepted");
  assert(test.events.length === 1 && test.events[0] === "https://challenges.cloudflare.com/turnstile/v0/siteverify", "Invalid token reached the database limiter or appointment insert");
});

Deno.test("rejects a valid token for another hostname or action", async () => {
  const wrongHost = harness({ hostname: "attacker.example" });
  const wrongHostResponse = await wrongHost.handler(wrongHost.request());
  assert(wrongHostResponse.status === 403, "Wrong Turnstile hostname was accepted");

  const wrongAction = harness({ action: "login" });
  const wrongActionResponse = await wrongAction.handler(wrongAction.request());
  assert(wrongActionResponse.status === 403, "Wrong Turnstile action was accepted");
});

Deno.test("submits only after server-side Turnstile validation and rate limiting", async () => {
  const test = harness();
  const response = await test.handler(test.request());
  const payload = await response.json();
  assert(response.status === 200, "Valid appointment request failed");
  assert(payload.appointmentId === appointmentId, "Appointment reference was not returned");
  assert(
    test.events[0] === "https://challenges.cloudflare.com/turnstile/v0/siteverify"
      && test.events[1] === "rpc:cbbs_allow_public_appointment_intake"
      && test.events[2] === "rpc:cbbs_submit_appointment_request",
    "Appointment creation did not follow challenge verification and rate limiting",
  );
});


Deno.test("rejects an image whose declared MIME type does not match its file signature", async () => {
  const test = harness();
  const response = await test.handler(test.requestWithImage(undefined, "image/jpeg"));
  assert(response.status === 415, "Mismatched image MIME type was accepted");
  assert(!test.events.includes("rpc:cbbs_submit_appointment_request"), "Invalid image reached appointment creation");
});

Deno.test("stores a valid private image only after appointment creation", async () => {
  const test = harness();
  const response = await test.handler(test.requestWithImage());
  const payload = await response.json();
  assert(response.status === 200, `Valid image appointment request failed: ${response.status} ${JSON.stringify(payload)}`);
  assert(payload.referenceImage === "attached", "Image was not reported as attached");
  assert(
    test.events.indexOf("rpc:cbbs_submit_appointment_request") < test.events.indexOf("reserve-image")
      && test.events.indexOf("reserve-image") < test.events.indexOf("upload-image")
      && test.events.indexOf("upload-image") < test.events.indexOf("mark-image-ready"),
    "Image storage did not follow appointment creation and metadata reservation",
  );
});

Deno.test("does not replace an image on an idempotent appointment retry", async () => {
  const test = harness({ duplicateImage: true });
  const response = await test.handler(test.requestWithImage());
  const payload = await response.json();
  assert(response.status === 200, `Duplicate image retry was not handled: ${response.status} ${JSON.stringify(payload)}`);
  assert(payload.referenceImage === "already_attached", "Existing image was not preserved");
  assert(!test.events.includes("upload-image"), "A retry overwrote an existing image");
});

Deno.test("cleans up pending metadata when private storage upload fails", async () => {
  const test = harness({ uploadFails: true });
  const response = await test.handler(test.requestWithImage());
  const payload = await response.json();
  assert(response.status === 502, `Storage failure was not reported: ${response.status} ${JSON.stringify(payload)}`);
  assert(payload.appointmentId === appointmentId, "Created appointment reference was lost after upload failure");
  assert(test.events.includes("delete-image-metadata"), "Pending metadata was not cleaned up after upload failure");
});
