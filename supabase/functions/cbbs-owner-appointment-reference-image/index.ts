import { withSupabase } from "@supabase/server";
import { createHandler } from "./handler.ts";

export default {
  fetch: withSupabase({ auth: "required" }, async (request, context) => {
    const verifyOwnerAal2 = async () => {
      const result = await context.supabase.rpc("cbbs_owner_mfa_status");
      const status = Array.isArray(result.data) ? result.data[0] : result.data;
      const userId = context.user?.id ?? "";
      if (
        result.error ||
        !status ||
        status.is_owner !== true ||
        status.access_granted !== true ||
        status.current_aal !== "aal2" ||
        !userId
      ) {
        return { ok: false as const, status: 403, code: "owner_aal2_required" };
      }
      return { ok: true as const, userId };
    };

    return createHandler({
      verifyOwnerAal2,
      readMetadata: async (appointmentId) => {
        const result = await context.supabaseAdmin
          .from("appointment_reference_images")
          .select("bucket_id,object_path,status")
          .eq("appointment_id", appointmentId)
          .maybeSingle();
        return { data: result.data, error: result.error };
      },
      createSignedUrl: async (bucketId, objectPath, expiresInSeconds) => {
        const result = await context.supabaseAdmin.storage
          .from(bucketId)
          .createSignedUrl(objectPath, expiresInSeconds);
        return {
          signedUrl: result.data?.signedUrl ?? null,
          error: result.error ? { message: result.error.message } : null,
        };
      },
    })(request);
  }),
};
