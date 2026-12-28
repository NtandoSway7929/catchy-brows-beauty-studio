import { withSupabase } from "@supabase/server";
import { createHandler, type RpcResult } from "./handler.ts";

export default {
  fetch: withSupabase({ auth: "none" }, async (request, context) => {
    const rpc = async (
      name: "cbbs_enqueue_owner_operational_summary",
      args: { p_period: "daily" | "weekly" },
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
      rpc,
    })(request);
  }),
};
