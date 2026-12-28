import { withSupabase } from "@supabase/server";
import {
  createHandler,
  type RpcName,
  type RpcResult,
} from "./handler.ts";

// No email or WhatsApp provider has been configured for CBBS.
// Keep both channels disabled until independent, tested adapters are approved.
// The worker will return before enqueueing reminders or claiming outbox rows.
const disabledTransport = {
  readyChannels: [],
  send: async () => ({
    accepted: false,
    errorCode: "provider_not_configured",
  }),
};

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

    return createHandler({
      env: (name) => Deno.env.get(name) ?? "",
      rpc,
      transport: disabledTransport,
    })(request);
  }),
};
