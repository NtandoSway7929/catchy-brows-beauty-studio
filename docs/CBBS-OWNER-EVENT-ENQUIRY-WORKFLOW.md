# CBBS event enquiry workflow

## Purpose

The public Events page accepts structured enquiries for group beauty services and occasions. The enquiry is not an appointment, quote, booking or confirmation. The owner reviews whether the studio can support the request before a quote is prepared in a separately approved workflow.

## Public submission

When configured, the GitHub Pages form sends the reviewed details to `cbbs-public-event-enquiry`. The Edge Function requires:

- An exact match to `CBBS_ALLOWED_ORIGIN`.
- A Cloudflare Turnstile token verified server-side for hostname `CBBS_TURNSTILE_EXPECTED_HOSTNAME` and action `cbbs_event_enquiry`.
- A trusted `cf-connecting-ip` header supplied by the Supabase edge ingress.
- A separate HMAC fingerprint limiter, capped at ten verified submissions per fingerprint per rolling hour.

Required Edge Function secrets are `CBBS_ALLOWED_ORIGIN`, `CBBS_TURNSTILE_EXPECTED_HOSTNAME`, `TURNSTILE_SECRET_KEY`, and `CBBS_RATE_LIMIT_HMAC_SECRET`. The browser uses only the public build values documented in [PAGES.md](../web/PAGES.md). No service-role key is exposed to the browser.

The database validates event date, group size, event type, service text, contact format and message lengths. Each new idempotency key creates a separate customer record: an unverified email address or phone number is not sufficient to merge a guest enquiry into an existing customer profile. Retries using the same idempotency key return the original enquiry.

## Owner workflow

The owner-only `/studio/events` workspace shows the latest 100 enquiries, with customer contact details available only to the verified owner. The owner may:

1. Mark a submitted enquiry as under review and save an internal note.
2. Decline a submitted or under-review enquiry with a recorded reason.

The status changes are audited. The decline reason and internal notes are not sent to the customer. New enquiries create one minimal internal owner inbox notification; it cannot be claimed by the external email/WhatsApp dispatcher.

## Explicit exclusions

This implementation does not create or send quotes, accept quotes, create event bookings, reserve calendar capacity, create payment obligations, process payments, or send customer notifications. It does not decide the final seven-day payment deadline or any deposit percentage. Those rules remain separate decisions before quote/booking implementation.

## Verification

The disposable PostgreSQL 17 suite covers public-role privilege isolation, service-role submission, exact retry idempotency, separate unverified guest records, verified-request rate limits, owner-only projections, status transition restrictions, audit history, and internal-only owner notification. Deno tests cover origin checks, Turnstile verification, action/hostname matching, rate limiting, payload validation and database RPC mapping.

This is a draft migration and code change only. It does not apply migrations to the live CBBS Supabase project, deploy Edge Functions, configure live secrets, or deploy the GitHub Pages site.
