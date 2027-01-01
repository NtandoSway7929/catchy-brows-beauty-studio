import type { DeliveryMessage, NotificationTransport, TransportResult } from "./handler.ts";

const ENDPOINT = "https://api.resend.com/emails";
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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function brandedHtml(subject: string, text: string): string {
  const accountUrl = "https://admin.catchybrowsbeautystudio.co.za/account";
  const paragraphs = text.split(/\\n\\s*\\n/).map((paragraph) => {
    const safe = escapeHtml(paragraph).replaceAll(
      escapeHtml(accountUrl),
      `<a href="${accountUrl}" style="color:#7b3fb3;font-weight:700;text-decoration:underline;">Open your account</a>`,
    );
    return safe
      ? `<p style="margin:0 0 16px;color:#39313f;font:15px/1.7 Arial,Helvetica,sans-serif;">${safe.replace(/\\n/g, "<br>")}</p>`
      : `<div style="height:8px;line-height:8px;font-size:8px;">&nbsp;</div>`;
  }).join("");

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:28px 12px;background:#f5f2f8;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
    <tr><td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;border-collapse:collapse;background:#ffffff;border-top:5px solid #7b3fb3;">
        <tr><td style="padding:28px 32px 22px;border-bottom:1px solid #ded8e7;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td width="46" height="46" align="center" valign="middle" style="width:46px;height:46px;background:#7b3fb3;color:#ffffff;font:bold 18px Georgia,serif;">CB</td>
            <td style="padding-left:14px;color:#7b3fb3;font:bold 21px/1.15 Arial,Helvetica,sans-serif;">Catchy Brows<br><span style="color:#625b6a;font-size:11px;font-weight:700;letter-spacing:2px;">BEAUTY STUDIO</span></td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:30px 32px 22px;">
          <h1 style="margin:0 0 22px;color:#211a2a;font:700 24px/1.25 Arial,Helvetica,sans-serif;">${escapeHtml(subject)}</h1>
          ${paragraphs}
        </td></tr>
        <tr><td style="padding:18px 32px 24px;border-top:1px solid #ded8e7;color:#625b6a;font:12px/1.6 Arial,Helvetica,sans-serif;">
          Catchy Brows Beauty Studio · Matsulu, Mpumalanga<br>
          <a href="https://catchybrowsbeautystudio.co.za" style="color:#7b3fb3;text-decoration:underline;">catchybrowsbeautystudio.co.za</a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

/** Resend adapter. It is inert unless the explicit enable switch and all config exist. */
export function createResendTransport(env: Environment, fetcher: Fetcher = fetch): NotificationTransport {
  const enabled = env("CBBS_EMAIL_DISPATCH_ENABLED").trim().toLowerCase() === "true";
  const apiKey = env("CBBS_RESEND_API_KEY").trim();
  const senderEmail = env("CBBS_RESEND_SENDER_EMAIL").trim();
  const senderName = env("CBBS_RESEND_SENDER_NAME").trim();

  const configured = enabled
    && apiKey.length >= 20
    && apiKey.length <= 512
    && !/[\r\n]/.test(apiKey)
    && validEmail(senderEmail)
    && senderEmail.toLowerCase().endsWith("@catchybrowsbeautystudio.co.za")
    && senderName.length >= 1
    && senderName.length <= 70
    && !/[\r\n<>]/.test(senderName);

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

      const body = {
        from: `${senderName} <${senderEmail}>`,
        to: [message.recipientEmail.trim()],
        subject: message.content.subject,
        text: message.content.text,
        html: brandedHtml(message.content.subject, message.content.text),
        // Correlation is limited to the opaque outbox UUID. The webhook handler
        // deliberately ignores Resend's recipient, subject and message content.
        tags: [{ name: "cbbs_notification_id", value: message.notificationId }],
      };

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
      let response: Response;
      try {
        response = await fetcher(ENDPOINT, {
          method: "POST",
          headers: {
            accept: "application/json",
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
            // Resend retains idempotency keys for 24 hours. Retries reuse the
            // immutable notification UUID and exactly the same rendered request.
            "Idempotency-Key": message.idempotencyKey,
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
        // A response without a valid email ID cannot be treated as accepted.
      }

      const responseId = isRecord(responseBody) ? responseBody.id : null;
      if (response.ok && typeof responseId === "string" && UUID.test(responseId)) {
        return { accepted: true, providerReference: responseId };
      }

      const errorName = isRecord(responseBody) && isRecord(responseBody.error)
        && typeof responseBody.error.name === "string"
        ? responseBody.error.name
        : isRecord(responseBody) && typeof responseBody.name === "string"
        ? responseBody.name
        : "";

      if (response.status === 429) return { accepted: false, errorCode: "provider_rate_limited" };
      if (response.status === 409 && errorName === "concurrent_idempotent_requests") {
        return { accepted: false, errorCode: "provider_temporary_failure" };
      }
      if (response.status === 408 || response.status === 425 || response.status >= 500) {
        return { accepted: false, errorCode: "provider_timeout" };
      }
      return { accepted: false, errorCode: "provider_rejected" };
    },
  };
}
