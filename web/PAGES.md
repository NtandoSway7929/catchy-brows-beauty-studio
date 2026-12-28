# GitHub Pages export

From the web directory, install dependencies with `npm ci`. Set `GITHUB_PAGES=1` and `NEXT_PUBLIC_SITE_URL` to `https://ntandosway7929.github.io/catchy-brows-beauty-studio/` before running `npm run build`, then run `node scripts/pages-export.mjs`.

The resulting `out` directory is the static site. Publish its contents to the root of the `gh-pages` branch. In repository Settings, Pages, choose Deploy from a branch, `gh-pages`, and `/ (root)`.

## Supabase browser configuration

The Pages deployment workflow reads three build-time values:

- Repository variable `NEXT_PUBLIC_SUPABASE_URL`: the CBBS Supabase project URL.
- Repository Actions secret `NEXT_PUBLIC_SUPABASE_ANON_KEY`: the Supabase anon/public key.
- Repository variable `NEXT_PUBLIC_TURNSTILE_SITE_KEY`: the public Cloudflare Turnstile site key for the GitHub Pages hostname.

These values are intentionally available to the static browser app. Never use a Supabase service-role or secret key in a browser bundle or as a `NEXT_PUBLIC_` variable. If a required Supabase value is missing, account sign-in stays disabled. If any of the three values is missing, online appointment submission stays disabled and the customer can still use the configured WhatsApp/email route. The Turnstile site key is public by design; the Turnstile secret key belongs only in Supabase Edge Function secrets.

Before enabling the live pages, apply and validate the CBBS migrations in the separate CBBS Supabase project. Also add the GitHub Pages account URL to Supabase Auth's allowed redirect URLs so confirmation emails can return to `/catchy-brows-beauty-studio/account/`.

## Booking behaviour

The public appointment form obtains a Cloudflare Turnstile challenge and submits through the `cbbs-public-appointment-intake` Supabase Edge Function. The browser cannot execute the underlying appointment-creation or rate-limit RPCs directly; those are restricted to the server-side service role. The database checks selected services against the published service catalogue and saves current price snapshots. Appointment requests have no end time until the studio sets the actual duration and agreed window; a request is not a confirmed booking.

Customer accounts can show only appointments linked by the owner to a verified email-matching customer record. Loyalty balances and rewards remain a frontend preview until their database and owner workflows are implemented.


## Event enquiry workflow

The public Events form can submit an online enquiry through the `cbbs-public-event-enquiry` Edge Function when the three public browser configuration values and the Edge Function's Turnstile/origin/rate-limit secrets are configured. Otherwise, the form continues to prepare a WhatsApp or email enquiry.

The function verifies the configured website origin and the Turnstile action `cbbs_event_enquiry`, then applies a separate ten-verified-submission-per-hour pseudonymous rate limit before calling service-role-only database functions. The database stores a structured enquiry and a new customer record for each new idempotency key; matching unverified email addresses or phone numbers are not treated as proof of identity.

Owners review the latest 100 enquiries at `/studio/events`. The review workflow permits only `submitted → under_review → declined`; decline reasons and review notes stay internal. This release does not issue quotes, accept quotes, create event bookings, reserve calendar capacity, create payment obligations or send customer messages. Those are separate business and release decisions.
