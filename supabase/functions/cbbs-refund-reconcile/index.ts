import { withSupabase } from "@supabase/server";
import { createHandler, type OwnerAuthResult, type RpcName, type RpcResult } from "./handler.ts";

export default {
  fetch: withSupabase({ auth: "required" }, async (request, context) => {
    const verifyOwnerAccess = async (): Promise<OwnerAuthResult> => {
      const mfaRes = await context.supabase.rpc("cbbs_owner_mfa_status");
      const status = Array.isArray(mfaRes.data) ? mfaRes.data[0] : mfaRes.data;
      const userId = context.user?.id ?? "";
      if (
        mfaRes.error
        || !status
        || status.is_owner !== true
        || status.access_granted !== true
        || !userId
      ) {
        return { ok: false, status: 403, code: "owner_access_required" };
      }
      return { ok: true, userId };
    };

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

    return createHandler({
      env: (name) => Deno.env.get(name) ?? "",
      verifyOwnerAccess,
      rpc,
    })(request);
  }),
};
