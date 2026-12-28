# CBBS event quotations, customer decisions and owner-confirmed bookings

## Purpose and status

This workflow extends the event enquiry workspace. It uses the existing event enquiry, quote, booking, payment obligation and calendar allocation records. It does not create a second booking or payment subsystem.

This is a draft PR implementation. Its database regression tests run against disposable PostgreSQL 17. It has not been applied to the live CBBS Supabase project, the Edge Function has not been deployed, secrets have not been configured, and GitHub Pages has not been deployed with this code.

## Quote preparation

The owner can prepare a quotation only after an event enquiry is under review. A quote contains between 1 and 50 lines, each with a description, quantity and unit amount in ZAR. The total is calculated in the database. The owner must enter the agreed deposit percentage; it is not defaulted or inferred.

The quote has terms and an expiry date. Expiry cannot be later than the existing seven-day final payment deadline. Only one quote may be awaiting response for an enquiry. A replacement supersedes the previous live quote and revokes its acceptance token. If an old quote expires, the enquiry returns to owner review and a revised quote can be prepared.

## Private acceptance link

The owner generates a 256-bit random token in the browser. Only its SHA-256 hash is stored in the database. The customer link carries the raw token in the URL fragment (`#token=...`), which is not sent to the GitHub Pages static host in the page request. The browser extracts the fragment and sends the token only in the body of a same-origin POST to the public quote Edge Function.

The Edge Function validates:
- Exact website origin.
- JSON request size and action.
- A trusted edge-provided client IP (never caller-supplied forwarded headers).
- A pseudonymous HMAC fingerprint rate limit, capped at 30 requests per hour per fingerprint.
- Cloudflare Turnstile success, expected hostname and a separate action for viewing or responding.

The Edge Function hashes the raw token with SHA-256 and invokes service-role-only database RPCs. The database never stores or returns the raw token. The public projection includes the customer display name and event/quote details required to identify the quotation, but it does not return the customer's email address, phone number or internal owner notes.

The owner copies the link and shares it manually through the appropriate contact channel. The system does not send a quote by email or WhatsApp automatically. Reissuing the link rotates the stored hash and immediately invalidates the older link.

## Customer decision

The customer may accept or decline an unexpired quote through the private page. A matching repeated decision is idempotent. A different second decision is rejected.

Acceptance changes the quote to accepted and the event enquiry to accepted. It creates no event booking, calendar allocation, payment obligation or payment request. Declining changes the quote to declined and returns the enquiry to owner review, allowing a revised quote to be prepared. Customer notes are limited to 1,000 characters and remain in the owner workspace.

The customer page explicitly says acceptance is not a confirmed booking, does not reserve the requested date and does not collect a deposit.

## Final owner confirmation

Only the owner can confirm a customer-accepted quote. The owner must enter the actual event start and end times in South African local time. The database checks that:
- The quote and enquiry are accepted.
- The start is in the future and falls on the accepted event date.
- The D-7 final payment deadline has not passed.
- The time does not overlap an active owner calendar block or another reserved calendar allocation.

The function acquires the existing shared calendar interval locks before checking conflicts. If successful, one database transaction creates the event booking, copies the quote line items, reserves the calendar interval, creates one payment obligation for the full quoted total due at the existing D-7 deadline, records an audit event and creates a minimal internal owner notification. A repeated owner confirmation returns the existing confirmed booking rather than creating a duplicate.

The deposit percentage is part of the agreed quotation only. Payment gateways remain paused and this page does not collect the deposit. After owner confirmation, the full quoted amount is recorded as due by the seven-day final payment deadline, with no grace period.

## Owner dashboard and inbox

The owner event workspace shows quote history, itemised amounts, quote state, customer response and booking state. A customer-accepted quote without a booking appears in the dashboard as awaiting owner confirmation. New internal alerts link back to the Event Enquiries workspace.

Quote acceptance, decline and final booking confirmation create internal owner alerts only. They do not enter the external email/WhatsApp delivery queue.

## Required production configuration before release

1. Apply timestamp-ordered migrations to the separate CBBS Supabase project and run the Security Advisor.
2. Deploy `cbbs-public-event-quote` with JWT verification disabled only because it performs its own exact-origin, Turnstile, rate-limit and hash-token checks.
3. Configure Edge Function secrets `CBBS_ALLOWED_ORIGIN`, `CBBS_TURNSTILE_EXPECTED_HOSTNAME`, `TURNSTILE_SECRET_KEY` and `CBBS_RATE_LIMIT_HMAC_SECRET`. Never expose these secrets in GitHub Pages browser variables.
4. Ensure the Turnstile site key is registered for the GitHub Pages hostname and that the four quote actions/hostname expectations are matched by the configured widget.
5. Build GitHub Pages with `NEXT_PUBLIC_SITE_URL=https://ntandosway7929.github.io/catchy-brows-beauty-studio/`, plus the existing public Supabase URL, anon key and Turnstile site key.
6. Perform an end-to-end test with a real owner account and a controlled test contact. Verify view, accept, decline, expiry, link reissue, calendar conflict and owner confirmation before enabling the flow for customers.

The service-role key must never be added to the site bundle or to a repository variable prefixed `NEXT_PUBLIC_`. The owner RPCs remain authenticated and owner-checked; the public quote database RPCs remain service-role-only.

## Verification coverage

The PostgreSQL 17 regression suite covers quote item totals, deposit calculations, expiry caps, token hashing and rotation, public and owner privilege boundaries, privacy of the public projection, customer accept/decline, no booking on acceptance, idempotent owner confirmation, booking item copy, full-total D-7 obligation, calendar reservation and overlap rejection. A separate two-session test proves that two competing accepted quotes cannot reserve the same calendar interval concurrently. Deno tests cover origin, trusted IP, Turnstile hostname/action, rate limiting, token hash mapping and safe errors. The website workflow checks lint/type quality and GitHub Pages static export.


## Owner-prepared customer service messages

The owner event workspace prepares copyable, fixed-purpose messages at two points in the workflow:

- **Quote issued:** the draft contains the quote reference, event date and private acceptance link. It explains that accepting a quote does not reserve the date and that the studio must confirm the booking separately.
- **Booking confirmed:** the draft reflects the confirmed event date and time, venue details where recorded, quoted amount and the booking's final payment deadline. It is not a payment receipt and does not infer that an outstanding obligation has been paid.

The workspace exposes the email copy action only when the customer record has an email address and transactional email is enabled. The WhatsApp copy action requires a phone number and the explicit transactional WhatsApp permission timestamp. A phone number alone never enables the WhatsApp action.

These are service messages only; promotional content is excluded. Direct-marketing consent remains purpose-specific and separate from transactional channel settings. The copy buttons only place a draft on the owner's clipboard. They do not send messages, create notification-outbox rows or enable the disabled email/WhatsApp dispatcher. The owner must still paste and send the message through the permitted channel. No production configuration or deployment is performed by this change.
