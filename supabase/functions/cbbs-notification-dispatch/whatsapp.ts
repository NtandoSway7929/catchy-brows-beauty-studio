// Meta WhatsApp Business Platform Cloud API adapter.
// Inert unless CBBS_WHATSAPP_DISPATCH_ENABLED=true and valid Meta credentials are configured.

import type { DeliveryMessage, NotificationTransport, TransportResult } from "./handler.ts";

const TIMEOUT_MS = 12_000;
const PHONE_ID_PATTERN = /^\d{5,30}$/;

type Environment = (name: string) => string;
type Fetcher = typeof fetch;

function normalizeZaPhone(raw: string): string | null {
  const digits = raw.replace(/[^0-9]/g, "");
  if (digits.length === 10 && digits.startsWith("0")) {
    return "27" + digits.slice(1);
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return digits;
  }
  return null;
}

export function createWhatsAppTransport(env: Environment, fetcher: Fetcher = fetch): NotificationTransport {
  const enabled = env("CBBS_WHATSAPP_DISPATCH_ENABLED").trim().toLowerCase() === "true";
  const accessToken = env("CBBS_WHATSAPP_ACCESS_TOKEN").trim();
  const phoneNumberId = env("CBBS_WHATSAPP_PHONE_NUMBER_ID").trim();

  const configured = enabled
    && accessToken.length >= 20
    && !/[\r\n]/.test(accessToken)
    && PHONE_ID_PATTERN.test(phoneNumberId);

  return {
    readyChannels: configured ? ["whatsapp"] : [],
    send: async (message: DeliveryMessage): Promise<TransportResult> => {
      if (!configured) return { accepted: false, errorCode: "provider_configuration_missing" };
      if (message.channel !== "whatsapp" || !message.recipientPhone) {
        return { accepted: false, errorCode: "provider_rejected" };
      }

      const to = normalizeZaPhone(message.recipientPhone);
      if (!to) return { accepted: false, errorCode: "provider_rejected" };

      const textBody = message.content.text.trim();
      if (!textBody || textBody.length > 4096) {
        return { accepted: false, errorCode: "provider_rejected" };
      }

      const endpoint = `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
      let response: Response;
      try {
        response = await fetcher(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to,
            type: "text",
            text: { preview_url: false, body: textBody },
          }),
          signal: controller.signal,
        });
      } catch {
        return { accepted: false, errorCode: "provider_timeout" };
      } finally {
        clearTimeout(timeout);
      }

      const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
      if (response.ok) {
        const messages = Array.isArray(payload?.messages) ? payload.messages : [];
        const first = messages[0] && typeof messages[0] === "object"
          ? messages[0] as Record<string, unknown>
          : null;
        return {
          accepted: true,
          providerReference: typeof first?.id === "string" ? first.id : null,
        };
      }
      if (response.status === 429) return { accepted: false, errorCode: "provider_rate_limited" };
      if (response.status >= 500) return { accepted: false, errorCode: "provider_timeout" };
      return { accepted: false, errorCode: "provider_rejected" };
    },
  };
}
