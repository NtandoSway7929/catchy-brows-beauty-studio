# GitHub Pages export

The public site is published at `https://catchybrowsbeautystudio.co.za/` from the `gh-pages` branch using the GitHub Actions workflow in the main repository. From the web directory, install dependencies with `npm ci`. Set `GITHUB_PAGES=1`, `GITHUB_PAGES_BASE_PATH=""`, and `NEXT_PUBLIC_SITE_URL="https://catchybrowsbeautystudio.co.za"` before running `npm run build`, then run `node scripts/pages-export.mjs`. The empty base path is intentional because the custom domain serves the site from `/`, not from a repository-name subdirectory.

The resulting `out` directory is the static site. Publish its contents to the root of the `gh-pages` branch. In repository Settings, Pages, choose Deploy from a branch, `gh-pages`, and `/ (root)`.

## Supabase browser configuration

The Pages deployment workflow reads three build-time values:

- Repository variable `NEXT_PUBLIC_SUPABASE_URL`: the CBBS Supabase project URL.
- Repository Actions secret `NEXT_PUBLIC_SUPABASE_ANON_KEY`: the Supabase anon/public key.
- Repository variable `NEXT_PUBLIC_TURNSTILE_SITE_KEY`: the public Cloudflare Turnstile site key for the GitHub Pages hostname.

These values are intentionally available to the static browser app. Never use a Supabase service-role or secret key in a browser bundle or as a `NEXT_PUBLIC_` variable. If a required Supabase value is missing, account sign-in stays disabled. If any of the three values is missing, online appointment submission stays disabled and the customer can still use the configured WhatsApp/email route. The Turnstile site key is public by design; the Turnstile secret key belongs only in Supabase Edge Function secrets.

Before enabling the live pages, apply and validate the CBBS migrations in the separate CBBS Supabase project. Also add `https://catchybrowsbeautystudio.co.za/account/` (and the exact confirmation callback URLs used by the deployed Auth flow) to Supabase Auth's allowed redirect URLs. The custom domain serves from `/`, so do not retain the old repository-name base path.

## Booking behaviour

The public appointment form obtains a Cloudflare Turnstile challenge and submits through the `cbbs-public-appointment-intake` Supabase Edge Function. The browser cannot execute the underlying appointment-creation or rate-limit RPCs directly; those are restricted to the server-side service role. The database checks selected services against the published service catalogue and saves current price snapshots. Appointment requests have no end time until the studio sets the actual duration and agreed window; a request is not a confirmed booking.

Customer accounts can show only appointments linked by the owner to a verified email-matching customer record. Loyalty balances and rewards remain a frontend preview until their database and owner workflows are implemented.


## Event enquiry workflow

The public Events form can submit an online enquiry through the `cbbs-public-event-enquiry` Edge Function when the three public browser configuration values and the Edge Function's Turnstile/origin/rate-limit secrets are configured. Otherwise, the form continues to prepare a WhatsApp or email enquiry.

The function verifies the configured website origin and the Turnstile action `cbbs_event_enquiry`, then applies a separate ten-verified-submission-per-hour pseudonymous rate limit before calling service-role-only database functions. The database stores a structured enquiry and a new customer record for each new idempotency key; matching unverified email addresses or phone numbers are not treated as proof of identity.

Owners review the latest 100 enquiries at `/studio/events`. The review workflow permits only `submitted → under_review → declined`; decline reasons and review notes stay internal. This release does not issue quotes, accept quotes, create event bookings, reserve calendar capacity, create payment obligations or send customer messages. Those are separate business and release decisions.


## Event quotations and owner-confirmed bookings

The owner can prepare an itemised quotation for an event enquiry in `/studio/events`. The quote includes a total, a deposit percentage, terms and an expiry time. The deposit percentage is displayed as a quote term; the current launch flow does not collect a deposit or use the paused payment gateways.

The owner generates a private single-customer quote link and shares it manually through the appropriate contact channel. The 256-bit raw token is placed in the URL fragment (`#token=...`), which is not sent in the static page request. The browser posts it only to the quote Edge Function; the database stores only its SHA-256 hash. The public `/event-quote/` page requires the configured Turnstile security check for both viewing and responding, and applies a separate server-side rate limit. The page does not display the customer's email address or phone number.

A customer can accept or decline the quote. Acceptance records the decision but does not reserve the event date, create a booking, issue a payment request or send a customer message. An accepted quote appears in the owner dashboard as awaiting final confirmation.

Only the owner can confirm an accepted quote. The owner must select the actual event start and end times. The database then checks the calendar, creates the booking, reserves the calendar interval, copies the quoted line items and creates the full quoted amount as a payment obligation due by the established seven-day final payment deadline. The deadline has no grace period. The current implementation does not automatically initiate payment or send transactional messages.

The quote page uses the root path on the public apex domain. Configure `NEXT_PUBLIC_SITE_URL` as described above; the production value is `https://catchybrowsbeautystudio.co.za`.

The quote endpoint requires the existing public browser values plus the following Supabase Edge Function secrets: `CBBS_ALLOWED_ORIGIN`, `CBBS_TURNSTILE_EXPECTED_HOSTNAME`, `TURNSTILE_SECRET_KEY`, and `CBBS_RATE_LIMIT_HMAC_SECRET`. Never put a Supabase service-role key, Turnstile secret or raw quote token in a browser bundle or database record.


## Custom-domain DNS target

The GitHub Pages project custom domain is the apex hostname `catchybrowsbeautystudio.co.za`. Once the Pages Settings custom domain has been saved, configure these records with the authoritative DNS provider:

| Type | Host | Value |
|---|---|---|
| A | `@` | `185.199.108.153` |
| A | `@` | `185.199.109.153` |
| A | `@` | `185.199.110.153` |
| A | `@` | `185.199.111.153` |
| CNAME | `www` | `NtandoSway7929.github.io` |

Remove only the old apex and `www` web-host A records after the GitHub Pages custom domain has been saved and the new records are ready. Preserve all mail, FTP, SMTP, POP and other service records. Do not change the domain's nameservers or delete records as part of this Pages configuration without a separately reviewed DNS migration.

## Admin hostname

The owner dashboard is intended to be served at `https://admin.catchybrowsbeautystudio.co.za/` by the existing `cbbs-session-broker` Worker custom domain. The Worker serves the static `/studio/*` and `/_next/*` assets from the apex Pages origin, but handles same-origin `/api/*` locally. The browser session cookie therefore remains host-only on the admin hostname; static asset requests do not forward the cookie or Authorization header to GitHub Pages.

Do not create an `admin` CNAME to GitHub Pages. The admin hostname requires the Worker custom domain to be deployed in the dedicated CBBS Cloudflare account, with `APP_ORIGIN=https://admin.catchybrowsbeautystudio.co.za`, `ASSET_ORIGIN=https://catchybrowsbeautystudio.co.za`, the Supabase public project configuration and a server-only `SESSION_ENCRYPTION_KEY`. The Cloudflare zone must be active before attaching the Worker custom domain.

The public-site `/studio/*` entry point redirects to the admin hostname. Customer-facing routes remain on the apex. The admin hostname is marked `noindex`; this does not replace owner role and AAL2 authorization enforced by the Worker and database.
