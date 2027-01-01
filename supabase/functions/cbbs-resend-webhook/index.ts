import { withSupabase } from "@supabase/server";
import { createResendWebhookHandler } from "./webhook_handler.ts";

export default {
  fetch: withSupabase({ auth: "none" }, async (request, context) => {
    const rpc = async (
      name: "cbbs_record_resend_delivery_event",
      args: Record<string, unknown>,
    ) => {
      const result = await context.supabaseAdmin.rpc(name, args as never);
      return {
        data: result.data,
        error: result.error
          ? { message: result.error.message, code: result.error.code }
          : null,
      };
    };

    return createResendWebhookHandler({
      env: (name) => Deno.env.get(name) ?? "",
      rpc,
    })(request);
  }),
};
