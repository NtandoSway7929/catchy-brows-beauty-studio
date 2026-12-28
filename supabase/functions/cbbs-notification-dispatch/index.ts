import { withSupabase } from "@supabase/server";
import {
  createHandler,
  type RpcName,
  type RpcResult,
} from "./handler.ts";

// No email or WhatsApp provider has been selected or configured for CBBS.
// Keep the endpoint non-delivering until an explicit, tested adapter replaces
// this disabled transport. The handler will return before claiming any outbox
// rows while ready is false.
const disabledTransport = {
  ready: false,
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
