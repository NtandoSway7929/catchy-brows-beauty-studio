export type CbbsUser = {
  id: string;
  email?: string;
};

export type CbbsSession = {
  user: CbbsUser;
};

export type OwnerMfaStatus = {
  is_owner: boolean;
  current_aal: string;
  required_aal: string;
  access_granted: boolean;
};

export type MfaFactor = {
  id: string;
  factor_type: "totp" | "phone";
  status: "verified" | "unverified";
  friendly_name?: string;
};

const OWNER_RPC_ALLOWLIST = new Set([
  "cbbs_owner_set_appointment_schedule",
  "cbbs_owner_confirm_appointment",
  "cbbs_owner_decline_appointment",
  "cbbs_owner_list_calendar_blocks",
  "cbbs_owner_week_calendar",
  "cbbs_owner_update_calendar_block",
  "cbbs_owner_create_calendar_block",
  "cbbs_owner_list_customers_pending_account_link",
  "cbbs_owner_link_customer_account_by_verified_email",
  "cbbs_owner_search_customers",
  "cbbs_owner_customer_appointment_history",
  "cbbs_owner_customer_audit_history",
  "cbbs_owner_customer_possible_matches",
  "cbbs_owner_customer_consent_history",
  "cbbs_owner_record_customer_marketing_consent",
  "cbbs_owner_update_customer_profile",
  "cbbs_owner_event_enquiry_workspace",
  "cbbs_owner_set_event_enquiry_status",
  "cbbs_owner_create_event_quote",
  "cbbs_owner_reissue_event_quote_link",
  "cbbs_owner_confirm_event_booking",
  "cbbs_owner_notification_backlog",
  "cbbs_owner_expire_notification_backlog",
  "cbbs_owner_notification_channel_review",
  "cbbs_owner_start_notification_channel_review",
  "cbbs_owner_decide_notification_channel_backlog",
  "cbbs_owner_approve_notification_channel",
  "cbbs_owner_notification_inbox",
  "cbbs_owner_mark_notification_read",
  "cbbs_owner_mark_all_notifications_read",
  "cbbs_owner_unread_notification_count",
  "cbbs_owner_list_appointment_reschedule_requests",
  "cbbs_owner_review_appointment_reschedule",
  "cbbs_owner_upcoming_confirmed_appointments",
  "cbbs_owner_operational_dashboard_summary",
  "cbbs_owner_studio_overview",
  "cbbs_owner_training_workspace",
  "cbbs_owner_update_training_programme",
  "cbbs_owner_create_training_programme",
  "cbbs_owner_update_training_session",
  "cbbs_owner_create_training_session",
  "cbbs_owner_confirm_training_enrolment",
  "cbbs_owner_decline_training_enrolment",
  "cbbs_owner_complete_booking",
  "cbbs_owner_list_loyalty_accounts",
  "cbbs_owner_customer_loyalty_ledger",
  "cbbs_owner_record_loyalty_transaction",
  "cbbs_owner_list_training_enquiries",
  "cbbs_owner_update_training_enquiry",
  "cbbs_owner_list_services_catalogue",
  "cbbs_owner_update_service",
  "cbbs_owner_list_payments",
  "cbbs_owner_list_pending_refunds",
  "cbbs_owner_record_manual_payment",
  "cbbs_owner_list_audit_events",
  "cbbs_owner_get_business_settings",
  "cbbs_owner_update_business_setting",
]);

const CUSTOMER_RPC_ALLOWLIST = new Set([
  "cbbs_customer_list_appointments",
  "cbbs_customer_request_appointment_reschedule",
  "cbbs_customer_loyalty_summary",
]);

const ERROR_MESSAGES: Record<string, string> = {
  not_authenticated: "Your session has expired. Sign in again.",
  owner_access_required: "Only the assigned CBBS owner account can access this workspace.",
  origin_not_allowed: "This request did not originate from the CBBS website.",
  session_broker_not_configured: "Secure studio authentication is not yet connected to this website.",
  session_unavailable: "Your secure session is temporarily unavailable. Try again.",
  session_refresh_unavailable: "Your secure session could not be refreshed. Try again.",
  rate_limited: "Too many requests. Wait before trying again.",
  operation_conflict: "The record changed or conflicts with another operation. Refresh and review it.",
  invalid_request: "The submitted information could not be accepted. Check it and try again.",
};

async function brokerRequest<T>(
  path: string,
  method: "GET" | "POST" | "DELETE" = "GET",
  body?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("The secure CBBS service could not be reached. No direct Supabase fallback was attempted.");
  }

  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code = data && typeof data === "object" && "error" in data
      ? String((data as { error: unknown }).error)
      : "";
    const message = ERROR_MESSAGES[code] || (
      response.status === 404
        ? "The secure CBBS API route is not connected to this website yet."
        : "The secure CBBS request failed. Try again or contact the studio administrator."
    );
    throw new Error(message);
  }
  return data as T;
}

export async function getBrokerSession(): Promise<CbbsSession | null> {
  try {
    return await brokerRequest<CbbsSession>("/api/session");
  } catch (error) {
    if (error instanceof Error && error.message === ERROR_MESSAGES.not_authenticated) return null;
    if (error instanceof Error && error.message === "Your session has expired. Sign in again.") return null;
    throw error;
  }
}

export function signInWithBroker(email: string, password: string): Promise<CbbsSession> {
  return brokerRequest<CbbsSession>("/api/session", "POST", { email: email.trim(), password });
}

export function signOutWithBroker(): Promise<void> {
  return brokerRequest<void>("/api/session", "DELETE");
}

export function registerCustomerWithBroker(
  email: string,
  password: string,
  fullName: string,
  phone?: string,
): Promise<{ registered: true }> {
  return brokerRequest<{ registered: true }>("/api/customer/register", "POST", {
    email: email.trim(),
    password,
    fullName: fullName.trim(),
    phone: phone?.trim() || null,
  });
}

export function getOwnerMfaStatus(): Promise<OwnerMfaStatus> {
  return brokerRequest<OwnerMfaStatus>("/api/session/mfa/status");
}

export function listMfaFactors(): Promise<{ all: MfaFactor[] }> {
  return brokerRequest<{ all: MfaFactor[] }>("/api/session/mfa/factors");
}

export function enrolTotpFactor(friendlyName = "CBBS studio owner"): Promise<{
  id: string;
  type: "totp";
  friendly_name: string;
  totp: { qr_code: string; secret: string; uri: string };
}> {
  return brokerRequest("/api/session/mfa/factors", "POST", {
    factor_type: "totp",
    friendly_name: friendlyName,
    issuer: "Catchy Brows Beauty Studio",
  });
}

export function createMfaChallenge(factorId: string): Promise<{ id: string }> {
  return brokerRequest(
    "/api/session/mfa/factors/" + encodeURIComponent(factorId) + "/challenge",
    "POST",
    {},
  );
}

export function verifyMfaChallenge(factorId: string, challengeId: string, code: string): Promise<{
  user: CbbsUser;
  status: OwnerMfaStatus;
}> {
  return brokerRequest(
    "/api/session/mfa/factors/" + encodeURIComponent(factorId) + "/verify",
    "POST",
    { challenge_id: challengeId, code },
  );
}

export function removePendingMfaFactor(factorId: string): Promise<void> {
  return brokerRequest("/api/session/mfa/factors/" + encodeURIComponent(factorId), "DELETE");
}

export async function ownerRpc<T = unknown>(rpcName: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!OWNER_RPC_ALLOWLIST.has(rpcName)) {
    throw new Error("This owner operation is not available through the CBBS API.");
  }
  return brokerRequest<T>("/api/owner/rpc/" + rpcName, "POST", args);
}

export async function customerRpc<T = unknown>(rpcName: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!CUSTOMER_RPC_ALLOWLIST.has(rpcName)) {
    throw new Error("This customer operation is not available through the CBBS API.");
  }
  return brokerRequest<T>("/api/customer/rpc/" + rpcName, "POST", args);
}

export function loadPendingOwnerAppointments<T = unknown>(): Promise<T[]> {
  return brokerRequest<T[]>("/api/owner/appointments/pending");
}

export type RefundReconciliationOutcome = {
  status: "succeeded" | "failed" | "rejected" | "unresolved";
  code?: string;
  limitation?: string;
  result?: unknown;
};

export async function reconcilePendingRefund(refundId: string): Promise<RefundReconciliationOutcome> {
  const response = await brokerFetch("/api/owner/refunds/reconcile", {
    method: "POST",
    body: JSON.stringify({ refundId }),
  });
  const data = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!data || typeof data !== "object") {
    throw new Error("The secure CBBS refund reconciliation service could not be reached.");
  }
  const outcome = data.status;
  if (outcome === "succeeded" || outcome === "failed" || outcome === "rejected" || outcome === "unresolved") {
    return {
      status: outcome,
      code: typeof data.code === "string" ? data.code : undefined,
      limitation: typeof data.limitation === "string" ? data.limitation : undefined,
      result: data.result,
    };
  }
  const code = typeof data.error === "string" ? data.error : "";
  throw new Error(ERROR_MESSAGES[code] || "Refund reconciliation could not be completed.");
}

/**
 * Same-origin API transport for client workspaces. Paths must remain under
 * /api; the Worker applies the authoritative route and operation allowlists.
 * No bearer token or public Supabase key is attached by the browser.
 */
export async function brokerFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (!path.startsWith("/api/") || path.startsWith("//")) {
    throw new Error("Only first-party CBBS API routes are permitted.");
  }
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(path, {
    ...init,
    headers,
    credentials: "same-origin",
    cache: "no-store",
  });
}
