import type { DeliveryMessage, NotificationTransport, TransportResult } from "./handler.ts";

const ENDPOINT = "https://api.brevo.com/v3/smtp/email";
const TIMEOUT_MS = 12_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

type Environment = (name: string) => string;
type Fetcher = typeof fetch;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validEmail(value: string): boolean {
  return value.length <= 254 && EMAIL.test(value);
}

function isProviderMessageId(value: unknown): value is string {
  return typeof value === "string"
    && value.length <= 200
    && /^<[a-z0-9._+-]{1,150}@[a-z0-9.-]{1,80}>$/i.test(value.trim());
}

/** Brevo adapter. It is inert unless the explicit enable switch and all config exist. */
export function createBrevoTransport(env: Environment, fetcher: Fetcher = fetch): NotificationTransport {
  const enabled = env("CBBS_EMAIL_DISPATCH_ENABLED").trim().toLowerCase() === "true";
  const apiKey = env("CBBS_BREVO_API_KEY").trim();
  const senderEmail = env("CBBS_BREVO_SENDER_EMAIL").trim();
  const senderName = env("CBBS_BREVO_SENDER_NAME").trim();

  const configured = enabled
    && apiKey.length >= 20
    && apiKey.length <= 512
    && !/[\r\n]/.test(apiKey)
    && validEmail(senderEmail)
    && senderName.length >= 1
    && senderName.length <= 70
    && !/[\r\n]/.test(senderName);

  return {
    readyChannels: configured ? ["email"] : [],
    send: async (message: DeliveryMessage): Promise<TransportResult> => {
      if (!configured) return { accepted: false, errorCode: "provider_configuration_missing" };

      if (
        message.channel !== "email"
        || !message.recipientEmail
        || !validEmail(message.recipientEmail.trim())
        || !UUID.test(message.notificationId)
        || message.notificationId !== message.idempotencyKey
        || message.content.channel !== "email"
        || !message.content.subject.trim()
        || message.content.subject.length > 255
        || !message.content.text.trim()
        || message.content.text.length > 10_000
      ) {
        return { accepted: false, errorCode: "provider_rejected" };
      }

      const recipientName = message.recipientName?.trim();
      const body = {
        sender: { email: senderEmail, name: senderName },
        to: [{
          email: message.recipientEmail.trim(),
          ...(recipientName && recipientName.length <= 100 ? { name: recipientName } : {}),
        }],
        subject: message.content.subject,
        textContent: message.content.text,
        headers: {
          // Brevo requires UUID idempotency keys; retries reuse the immutable outbox ID.
          IdempotencyKey: message.idempotencyKey,
          // Brevo returns custom headers in transactional webhook payloads.
          "X-Mailin-custom": `cbbs_notification_id=${message.notificationId}`,
        },
      };

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
      let response: Response;
      try {
        response = await fetcher(ENDPOINT, {
          method: "POST",
          headers: {
            accept: "application/json",
            "api-key": apiKey,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch {
        // Acceptance may have happened before the connection failed.
        return { accepted: false, errorCode: "provider_timeout" };
      } finally {
        clearTimeout(timeout);
      }

      let responseBody: unknown = null;
      try {
        responseBody = await response.json();
      } catch {
        // A 201 alone confirms acceptance; the webhook can reconcile final delivery.
      }

      if (isRecord(responseBody) && responseBody.code === "duplicate_parameter") {
        // Brevo confirms this UUID key was already processed within its TTL.
        return { accepted: true };
      }
      if (response.status === 201) {
        return {
          accepted: true,
          providerReference: isRecord(responseBody) && isProviderMessageId(responseBody.messageId)
            ? responseBody.messageId.trim()
            : null,
        };
      }
      if (response.status === 429) return { accepted: false, errorCode: "provider_rate_limited" };
      if (response.status === 408 || response.status === 425 || response.status >= 500) {
        return { accepted: false, errorCode: "provider_timeout" };
      }
      return { accepted: false, errorCode: "provider_rejected" };
    },
  };
}
