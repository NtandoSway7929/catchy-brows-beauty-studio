import { createHandler, type OwnerReferenceImageDependencies } from "./handler.ts";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

const appointmentId = "123e4567-e89b-42d3-a456-426614174000";
const objectPath = appointmentId + "/reference.webp";

function harness(overrides: Partial<OwnerReferenceImageDependencies> = {}) {
  const calls: unknown[][] = [];
  const dependencies: OwnerReferenceImageDependencies = {
    verifyOwnerAccess: async () => ({ ok: true, userId: "owner-user-id" }),
    readMetadata: async (id) => {
      calls.push(["readMetadata", id]);
      return {
        data: { bucket_id: "appointment-references", object_path: objectPath, status: "ready" },
        error: null,
      };
    },
    createSignedUrl: async (bucket, path, ttl) => {
      calls.push(["createSignedUrl", bucket, path, ttl]);
      return { signedUrl: "https://project.supabase.co/storage/v1/object/sign/appointment-references/reference?token=short-lived", error: null };
    },
    ...overrides,
  };
  return { handler: createHandler(dependencies), calls };
}

function request(id: string = appointmentId) {
  return new Request("https://project.supabase.co/functions/v1/cbbs-owner-appointment-reference-image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appointmentId: id }),
  });
}

Deno.test("rejects requests without the assigned owner role before looking up image metadata", async () => {
  const test = harness({
    verifyOwnerAccess: async () => ({ ok: false, status: 403, code: "owner_access_required" }),
  });
  const response = await test.handler(request());
  assert(response.status === 403, "non-owner caller was accepted");
  assert(test.calls.length === 0, "metadata was queried before owner authorization");
});

Deno.test("returns a short-lived signed URL for a ready appointment image", async () => {
  const test = harness();
  const response = await test.handler(request());
  const body = await response.json();
  assert(response.status === 200, "ready image was not served");
  assert(body.expiresInSeconds === 60, "signed URL lifetime was not 60 seconds");
  assert(test.calls.some((call) => call[0] === "createSignedUrl" && call[3] === 60), "signed URL was not created with 60-second TTL");
});

Deno.test("does not sign pending, wrong-bucket or mismatched-path metadata", async () => {
  for (const data of [
    { bucket_id: "public", object_path: objectPath, status: "ready" },
    { bucket_id: "appointment-references", object_path: "another-appointment/file.png", status: "ready" },
    { bucket_id: "appointment-references", object_path: objectPath, status: "pending" },
  ]) {
    const test = harness({ readMetadata: async () => ({ data, error: null }) });
    const response = await test.handler(request());
    assert(response.status === 404, "unsafe metadata was exposed");
    assert(!test.calls.some((call) => call[0] === "createSignedUrl"), "unsafe object was signed");
  }
});

Deno.test("does not reveal whether an image exists to a non-owner", async () => {
  const test = harness({
    verifyOwnerAccess: async () => ({ ok: false, status: 403, code: "owner_access_required" }),
  });
  const response = await test.handler(request("123e4567-e89b-42d3-a456-426614174001"));
  assert(response.status === 403, "unauthorized caller learned image existence");
});
