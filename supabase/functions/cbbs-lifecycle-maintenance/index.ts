import { withSupabase } from "@supabase/server";
import { createHandler, type RpcName, type RpcResult } from "./handler.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default {
  fetch: withSupabase({ auth: "none" }, async (request, context) => {
    const rpc = async (
      name: RpcName,
      args: Record<string, unknown>,
    ): Promise<RpcResult> => {
      const result = await context.supabaseAdmin.rpc(name, args as never);
      return {
        data: result.data,
        error: result.error
          ? { message: result.error.message, code: result.error.code }
          : null,
      };
    };

    const cleanupReferenceImages = async () => {
      const admin = context.supabaseAdmin;
      const claim = await admin.rpc("cbbs_claim_appointment_reference_image_deletions", {
        p_limit: 20,
      });
      if (claim.error) throw new Error("reference_image_claim_failed");

      let deleted = 0;
      let failed = 0;
      for (const item of claim.data ?? []) {
        const appointmentId = String(item.appointment_id ?? "");
        const bucketId = String(item.bucket_id ?? "");
        const objectPath = String(item.object_path ?? "");
        const validPath = UUID_PATTERN.test(appointmentId)
          && bucketId === "appointment-references"
          && objectPath.startsWith(`${appointmentId}/`)
          && !objectPath.includes("..")
          && !objectPath.includes("//");

        const recordFailure = async (code: string) => {
          await admin.rpc("cbbs_fail_appointment_reference_image_deletion", {
            p_appointment_id: appointmentId,
            p_error_code: code,
          });
          failed += 1;
        };

        if (!validPath) {
          if (UUID_PATTERN.test(appointmentId)) await recordFailure("invalid_object_path");
          else failed += 1;
          continue;
        }

        try {
          const slash = objectPath.lastIndexOf("/");
          const folder = objectPath.slice(0, slash);
          const fileName = objectPath.slice(slash + 1);
          if (!fileName) {
            await recordFailure("invalid_object_path");
            continue;
          }

          const storage = admin.storage.from(bucketId);
          // Removing an already-missing object is acceptable only after the
          // subsequent list operation confirms that the exact object is absent.
          await storage.remove([objectPath]);
          const verification = await storage.list(folder, { search: fileName, limit: 100 });
          if (verification.error) {
            await recordFailure("storage_verification_failed");
            continue;
          }
          const stillExists = (verification.data ?? []).some((entry) => entry.name === fileName);
          if (stillExists) {
            await recordFailure("storage_object_still_exists");
            continue;
          }

          const finalized = await admin.rpc("cbbs_finalize_appointment_reference_image_deletion", {
            p_appointment_id: appointmentId,
          });
          if (finalized.error || finalized.data !== true) {
            await recordFailure("metadata_finalize_failed");
            continue;
          }
          deleted += 1;
        } catch {
          await recordFailure("storage_cleanup_failed");
        }
      }
      return { deleted, failed };
    };

    return createHandler({
      env: (name) => Deno.env.get(name) ?? "",
      rpc,
      cleanupReferenceImages,
    })(request);
  }),
};
