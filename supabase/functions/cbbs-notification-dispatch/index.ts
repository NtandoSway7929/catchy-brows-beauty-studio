import { withSupabase } from "@supabase/server";
import {
  createHandler,
  type DeliveryChannel,
  type DeliveryMessage,
  type NotificationTransport,
  type RpcName,
  type RpcResult,
  type TransportResult,
} from "./handler.ts";
import { createResendTransport } from "./resend.ts";
import { createWhatsAppTransport } from "./whatsapp.ts";

// Each channel is independently gated on explicit enablement + valid provider credentials.
// No provider credentials are hard-coded in source.
function createCompositeTransport(env: (name: string) => string): NotificationTransport {
  const resend = createResendTransport(env);
  const whatsapp = createWhatsAppTransport(env);
  const readyChannels: DeliveryChannel[] = [
    ...resend.readyChannels,
    ...whatsapp.readyChannels,
  ];

  return {
    readyChannels,
    send: async (message: DeliveryMessage): Promise<TransportResult> => {
      if (message.channel === "email") return resend.send(message);
      if (message.channel === "whatsapp") return whatsapp.send(message);
      return { accepted: false, errorCode: "provider_rejected" };
    },
  };
}

const transport = createCompositeTransport((name) => Deno.env.get(name) ?? "");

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
