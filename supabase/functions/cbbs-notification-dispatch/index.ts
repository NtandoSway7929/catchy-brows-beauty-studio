import { withSupabase } from "@supabase/server";
import {
  createHandler,
  type RpcName,
  type RpcResult,
} from "./handler.ts";
import { createBrevoTransport } from "./brevo.ts";

// Brevo exposes email only after explicit enablement and complete sender/API
// configuration. No provider credentials are hard-coded in source.
const transport = createBrevoTransport((name) => Deno.env.get(name) ?? "");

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
      transport,
    })(request);
  }),
};
