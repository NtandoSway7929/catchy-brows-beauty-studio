import { withSupabase } from "@supabase/server";
import { createHandler, type RpcName, type RpcResult } from "./handler.ts";

export default {
  fetch: withSupabase({ auth: "none" }, async (request, context) => {
    const admin = context.supabaseAdmin;
    const rpc = async (
      name: RpcName,
      args: Record<string, unknown>,
    ): Promise<RpcResult> => {
      const result = await admin.rpc(name, args as never);
      return {
        data: result.data,
        error: result.error
          ? { message: result.error.message, code: result.error.code }
          : null,
      };
    };

    return createHandler({
      env: (name) => Deno.env.get(name) ?? "",
      rpc,
      reserveImage: async (appointmentId, objectPath, contentType, sizeBytes) => {
        const result = await admin.from("appointment_reference_images").insert({
          appointment_id: appointmentId,
          bucket_id: "appointment-references",
          object_path: objectPath,
          content_type: contentType,
          size_bytes: sizeBytes,
          status: "pending",
        }).select("appointment_id").maybeSingle();
        if (result.error?.code === "23505") return { inserted: false, error: result.error };
        return { inserted: Boolean(result.data), error: result.error };
      },
      uploadImage: async (objectPath, bytes, contentType) => {
        const result = await admin.storage.from("appointment-references").upload(
          objectPath,
          bytes,
          { contentType, cacheControl: "3600", upsert: false },
        );
        return { error: result.error ? { message: result.error.message } : null };
      },
      markImageReady: async (appointmentId) => {
        const result = await admin.from("appointment_reference_images")
          .update({ status: "ready" })
          .eq("appointment_id", appointmentId)
          .eq("status", "pending")
          .select("appointment_id")
          .maybeSingle();
        return { error: result.error ?? (!result.data ? { message: "Image metadata was not finalised." } : null) };
      },
      deleteImage: async (objectPath) => {
        const result = await admin.storage.from("appointment-references").remove([objectPath]);
        return { error: result.error ? { message: result.error.message } : null };
      },
      deleteImageMetadata: async (appointmentId) => {
        const result = await admin.from("appointment_reference_images")
          .delete()
          .eq("appointment_id", appointmentId)
          .eq("status", "pending");
        return { error: result.error ? { message: result.error.message } : null };
      },
    })(request);
  }),
};
