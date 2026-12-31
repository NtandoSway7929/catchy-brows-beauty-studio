import { renderNotification, type RenderedNotification } from "./templates.ts";

export type RpcName =
  | "cbbs_enqueue_due_appointment_reminders"
  | "cbbs_claim_notification_batch"
  | "cbbs_authorize_notification_send"
  | "cbbs_complete_notification_attempt";

export type RpcResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type DeliveryMessage = {
  notificationId: string;
  idempotencyKey: string;
  eventType: string;
  channel: string;
  recipientName: string | null;
  recipientEmail: string | null;
  recipientPhone: string | null;
  content: RenderedNotification;
};

export type TransportResult = {
  accepted: boolean;
  providerReference?: string | null;
  errorCode?: string | null;
};

export type DeliveryChannel = "email" | "whatsapp";

export type NotificationTransport = {
  /** Only channels backed by a real, tested adapter may be listed here. */
  readyChannels: readonly DeliveryChannel[];
  send: (message: DeliveryMessage) => Promise<TransportResult>;
};

export type DispatcherDependencies = {
  env: (name: string) => string;
  rpc: (name: RpcName, args: Record<string, unknown>) => Promise<RpcResult>;
  transport: NotificationTransport;
  now?: () => number;
};

type ClaimedNotification = {
  notification_id: string;
  lease_token: string;
  event_type: string;
  channel: string;
  attempt_number: number;
};

type AuthorizedNotification = {
  authorized: boolean;
  event_type: string | null;
  channel: string | null;
  recipient_name: string | null;
  recipient_email: string | null;
  recipient_phone: string | null;
  payload: unknown;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BATCH_SIZE = 10;
const LEASE_SECONDS = 120;
const MAX_RETRY_SECONDS = 6 * 60 * 60;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstRow(value: unknown): Record<string, unknown> | null {
  if (Array.isArray(value)) return isRecord(value[0]) ? value[0] : null;
  return isRecord(value) ? value : null;
}

function parseClaim(value: unknown): ClaimedNotification | null {
  if (!isRecord(value)) return null;
  const notificationId = value.notification_id;
  const leaseToken = value.lease_token;
  const eventType = value.event_type;
  const channel = value.channel;
  const attemptNumber = value.attempt_number;

  if (typeof notificationId !== "string" || !UUID_PATTERN.test(notificationId)) return null;
  if (typeof leaseToken !== "string" || !UUID_PATTERN.test(leaseToken)) return null;
  if (typeof eventType !== "string" || eventType.length < 1 || eventType.length > 160) return null;
  if (typeof channel !== "string" || channel.length < 1 || channel.length > 40) return null;
  if (
    typeof attemptNumber !== "number"
    || !Number.isSafeInteger(attemptNumber)
    || attemptNumber < 1
  ) return null;

  return {
    notification_id: notificationId,
    lease_token: leaseToken,
    event_type: eventType,
    channel,
    attempt_number: attemptNumber,
  };
}

async function secretMatches(candidate: string, expected: string): Promise<boolean> {
  if (!candidate || candidate.length > 512 || !expected) return false;
  const encoder = new TextEncoder();
  const [candidateHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(candidate)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const candidateBytes = new Uint8Array(candidateHash);
  const expectedBytes = new Uint8Array(expectedHash);
  let difference = 0;
  for (let index = 0; index < expectedBytes.length; index += 1) {
    difference |= candidateBytes[index] ^ expectedBytes[index];
  }
  return difference === 0;
}

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function safeProviderReference(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim();
  if (/^[a-z0-9._:-]{1,200}$/i.test(cleaned)) return cleaned;
  // Brevo returns a message-id in angle-bracketed email-address form.
  return /^<[a-z0-9._+-]{1,150}@[a-z0-9.-]{1,80}>$/i.test(cleaned) ? cleaned : null;
}

function safeErrorCode(value: unknown): string {
  const allowed = new Set([
    "provider_request_failed",
    "provider_temporary_failure",
    "provider_rate_limited",
    "provider_rejected",
    "provider_timeout",
    "provider_configuration_missing",
    "notification_template_unavailable",
    "provider_delivery_failed",
  ]);
  if (typeof value !== "string") return "provider_delivery_failed";
  const candidate = value.trim().toLowerCase();
  return allowed.has(candidate) ? candidate : "provider_delivery_failed";
}

function retryAt(attemptNumber: number, now: number): string {
  const exponent = Math.max(0, Math.min(10, attemptNumber - 1));
  const delaySeconds = Math.min(MAX_RETRY_SECONDS, 60 * (2 ** exponent));
  return new Date(now + delaySeconds * 1000).toISOString();
}

function parseAuthorization(value: unknown): AuthorizedNotification | null {
  const row = firstRow(value);
  if (!row || row.authorized !== true) return null;
  if (typeof row.event_type !== "string" || typeof row.channel !== "string") return null;

  return {
    authorized: true,
    event_type: row.event_type,
    channel: row.channel,
    recipient_name: typeof row.recipient_name === "string" ? row.recipient_name : null,
    recipient_email: typeof row.recipient_email === "string" ? row.recipient_email : null,
    recipient_phone: typeof row.recipient_phone === "string" ? row.recipient_phone : null,
    payload: row.payload,
  };
}

export function createHandler(dependencies: DispatcherDependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return jsonResponse(405, { code: "method_not_allowed" });
    }

    const workerSecret = dependencies.env("CBBS_NOTIFICATION_WORKER_SECRET");
    if (workerSecret.length < 32) {
      return jsonResponse(503, { code: "worker_secret_not_configured" });
    }

    const authorization = request.headers.get("authorization") ?? "";
    const suppliedSecret = authorization.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : "";

    if (!await secretMatches(suppliedSecret, workerSecret)) {
      return jsonResponse(401, { code: "unauthorized" });
    }

    // Each enabled channel is independently backed by a real provider adapter.
    // An empty, duplicated or unsupported channel list fails closed before
    // reminders are enqueued or outbox rows are claimed.
    const configuredChannels = dependencies.transport.readyChannels;
    if (
      !Array.isArray(configuredChannels)
      || configuredChannels.length < 1
      || configuredChannels.length > 2
      || configuredChannels.some((channel) => channel !== "email" && channel !== "whatsapp")
      || new Set(configuredChannels).size !== configuredChannels.length
    ) {
      return jsonResponse(503, { code: "delivery_provider_not_configured" });
    }
    const enabledChannels = [...configuredChannels];

    // Generate due six-hour reminders immediately before claiming the batch.
    // This keeps reminder creation and dispatch on the same enabled invocation.
    let reminderEnqueueResult: RpcResult;
    try {
      reminderEnqueueResult = await dependencies.rpc(
        "cbbs_enqueue_due_appointment_reminders",
        {},
      );
    } catch {
      return jsonResponse(503, { code: "appointment_reminder_enqueue_unavailable" });
    }

    if (reminderEnqueueResult.error) {
      return jsonResponse(503, { code: "appointment_reminder_enqueue_unavailable" });
    }

    const remindersQueued = reminderEnqueueResult.data;
    if (
      typeof remindersQueued !== "number"
      || !Number.isSafeInteger(remindersQueued)
      || remindersQueued < 0
    ) {
      return jsonResponse(502, { code: "invalid_appointment_reminder_enqueue_response" });
    }

    let claimResult: RpcResult;
    try {
      claimResult = await dependencies.rpc("cbbs_claim_notification_batch", {
        p_batch_size: BATCH_SIZE,
        p_lease_seconds: LEASE_SECONDS,
        p_channels: enabledChannels,
      });
    } catch {
      return jsonResponse(503, { code: "notification_claim_unavailable" });
    }

    if (claimResult.error) {
      return jsonResponse(503, { code: "notification_claim_unavailable" });
    }
    if (!Array.isArray(claimResult.data)) {
      return jsonResponse(502, { code: "invalid_notification_claim_response" });
    }

    const summary = {
      remindersQueued,
      claimed: claimResult.data.length,
      sent: 0,
      failed: 0,
      unauthorized: 0,
      malformed: 0,
      preflightErrors: 0,
      templateErrors: 0,
      completionErrors: 0,
      providerAcceptedUnacknowledged: 0,
    };
    const now = dependencies.now ?? Date.now;

    for (const rawClaim of claimResult.data) {
      const claim = parseClaim(rawClaim);
      if (!claim) {
        summary.malformed += 1;
        continue;
      }
      // Defence in depth: even a malformed or stale claim response cannot
      // cause a channel that this deployment has not enabled to be sent.
      if (!enabledChannels.includes(claim.channel as "email" | "whatsapp")) {
        summary.malformed += 1;
        continue;
      }

      let preflight: RpcResult;
      try {
        preflight = await dependencies.rpc("cbbs_authorize_notification_send", {
          p_notification_id: claim.notification_id,
          p_lease_token: claim.lease_token,
        });
      } catch {
        summary.preflightErrors += 1;
        continue;
      }

      if (preflight.error) {
        summary.preflightErrors += 1;
        continue;
      }

      const approved = parseAuthorization(preflight.data);
      if (!approved) {
        summary.unauthorized += 1;
        continue;
      }

      // The authorization RPC is the final database check before this provider
      // call. Marketing recipients and payloads are only available after it.
      if (
        approved.event_type !== claim.event_type
        || approved.channel !== claim.channel
        || (approved.channel === "email" && !approved.recipient_email?.trim())
        || (approved.channel === "whatsapp" && !approved.recipient_phone?.trim())
      ) {
        summary.malformed += 1;
        continue;
      }

      const renderedContent = renderNotification(
        approved.event_type,
        approved.channel,
        approved.payload,
      );
      if (!renderedContent) {
        summary.malformed += 1;
        summary.templateErrors = (summary.templateErrors ?? 0) + 1;
        try {
          const completion = await dependencies.rpc("cbbs_complete_notification_attempt", {
            p_notification_id: claim.notification_id,
            p_lease_token: claim.lease_token,
            p_outcome: "failed",
            p_retry_at: retryAt(claim.attempt_number, now()),
            p_provider_reference: null,
            p_error_code: "notification_template_unavailable",
          });
          if (completion.error) summary.completionErrors += 1;
          else summary.failed += 1;
        } catch {
          summary.completionErrors += 1;
        }
        continue;
      }

      const message: DeliveryMessage = {
        notificationId: claim.notification_id,
        idempotencyKey: claim.notification_id,
        eventType: approved.event_type,
        channel: approved.channel,
        recipientName: approved.recipient_name,
        recipientEmail: approved.recipient_email,
        recipientPhone: approved.recipient_phone,
        content: renderedContent,
      };

      let result: TransportResult;
      try {
        result = await dependencies.transport.send(message);
      } catch {
        result = { accepted: false, errorCode: "provider_request_failed" };
      }

      const accepted = result.accepted === true;
      const completionArgs = {
        p_notification_id: claim.notification_id,
        p_lease_token: claim.lease_token,
        p_outcome: accepted ? "sent" : "failed",
        // Keep ambiguous provider outcomes on a short same-key retry cadence
        // inside Brevo's documented 30-minute idempotency window.
        p_retry_at: accepted
          ? null
          : safeErrorCode(result.errorCode) === "provider_timeout"
          ? new Date(now() + 60_000).toISOString()
          : retryAt(claim.attempt_number, now()),
        p_provider_reference: accepted
          ? safeProviderReference(result.providerReference)
          : null,
        p_error_code: accepted ? null : safeErrorCode(result.errorCode),
      };

      try {
        const completion = await dependencies.rpc(
          "cbbs_complete_notification_attempt",
          completionArgs,
        );
        if (completion.error) {
          summary.completionErrors += 1;
          if (accepted) summary.providerAcceptedUnacknowledged += 1;
          continue;
        }
      } catch {
        summary.completionErrors += 1;
        if (accepted) summary.providerAcceptedUnacknowledged += 1;
        continue;
      }

      if (accepted) summary.sent += 1;
      else summary.failed += 1;
    }

    return jsonResponse(200, { status: "processed", ...summary });
  };
}
