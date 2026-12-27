# GitHub Pages export

From the web directory, install dependencies with `npm ci`. Set `GITHUB_PAGES=1` and `NEXT_PUBLIC_SITE_URL` to `https://ntandosway7929.github.io/catchy-brows-beauty-studio/` before running `npm run build`, then run `node scripts/pages-export.mjs`.

The resulting `out` directory is the static site. Publish its contents to the root of the `gh-pages` branch. In repository Settings, Pages, choose Deploy from a branch, `gh-pages`, and `/ (root)`.

## Supabase browser configuration

The Pages deployment workflow reads two build-time values:

- Repository variable `NEXT_PUBLIC_SUPABASE_URL`: the CBBS Supabase project URL.
- Repository Actions secret `NEXT_PUBLIC_SUPABASE_ANON_KEY`: the Supabase anon/public key.

These values are intentionally made available to the static browser app. Never use a Supabase service-role key in a browser bundle or as a `NEXT_PUBLIC_` variable. If either value is missing, account sign-in and direct appointment submission stay disabled; appointment enquiries can still use the configured WhatsApp/email route.

Before enabling the live pages, apply and validate the CBBS migrations in the separate CBBS Supabase project. Also add the GitHub Pages account URL to Supabase Auth's allowed redirect URLs so confirmation emails can return to `/catchy-brows-beauty-studio/account/`.

## Booking behaviour

The public appointment form submits through the restricted `cbbs_submit_appointment_request` RPC. It does not receive direct anonymous table-write access. The database checks the selected services against the published service catalogue and saves current price snapshots. Appointment requests have no end time until the studio sets the actual duration and agreed window; a request is not a confirmed booking.

Customer accounts can show only appointments linked by the owner to a verified email-matching customer record. Loyalty balances and rewards remain a frontend preview until their database and owner workflows are implemented.
