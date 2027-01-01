export type OwnerAuthResult =
  | { ok: true; userId: string }
  | { ok: false; status: number; code: string };

export type ImageMetadataResult = {
  data: { bucket_id: string; object_path: string; status: string } | null;
  error: { message?: string; code?: string } | null;
};

export type SignedUrlResult = {
  signedUrl: string | null;
  error: { message?: string } | null;
};

export type OwnerReferenceImageDependencies = {
  verifyOwnerAccess: () => Promise<OwnerAuthResult>;
  readMetadata: (appointmentId: string) => Promise<ImageMetadataResult>;
  createSignedUrl: (bucketId: string, objectPath: string, expiresInSeconds: number) => Promise<SignedUrlResult>;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BUCKET_ID = "appointment-references";
const SIGNED_URL_TTL_SECONDS = 60;

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Cache-Control": "no-store, max-age=0",
      "Pragma": "no-cache",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export function createHandler(dependencies: OwnerReferenceImageDependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return jsonResponse(405, { code: "method_not_allowed" });
    }

    const auth = await dependencies.verifyOwnerAccess();
    if (!auth.ok) return jsonResponse(auth.status, { code: auth.code });

    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return jsonResponse(415, { code: "json_required" });
    }

    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (!Number.isFinite(contentLength) || contentLength > 4096) {
      return jsonResponse(413, { code: "request_too_large" });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(400, { code: "invalid_request" });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonResponse(400, { code: "invalid_request" });
    }
    const appointmentId = (body as Record<string, unknown>).appointmentId;
    if (typeof appointmentId !== "string" || !UUID_PATTERN.test(appointmentId)) {
      return jsonResponse(400, { code: "invalid_appointment_id" });
    }

    const metadata = await dependencies.readMetadata(appointmentId);
    if (metadata.error || !metadata.data) {
      return jsonResponse(404, { code: "reference_image_not_found" });
    }
    const row = metadata.data;
    if (
      row.bucket_id !== BUCKET_ID ||
      row.status !== "ready" ||
      !row.object_path.startsWith(appointmentId + "/") ||
      row.object_path.length > 512
    ) {
      return jsonResponse(404, { code: "reference_image_not_found" });
    }

    const signed = await dependencies.createSignedUrl(
      BUCKET_ID,
      row.object_path,
      SIGNED_URL_TTL_SECONDS,
    );
    if (signed.error || !signed.signedUrl || !/^https:\/\//i.test(signed.signedUrl)) {
      return jsonResponse(502, { code: "reference_image_unavailable" });
    }

    return jsonResponse(200, {
      appointmentId,
      signedUrl: signed.signedUrl,
      expiresInSeconds: SIGNED_URL_TTL_SECONDS,
    });
  };
}
