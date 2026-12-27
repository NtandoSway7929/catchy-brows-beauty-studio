# CBBS public appointment intake security

**Status:** Implemented in the draft source branch only. Not deployed to the managed Supabase project or GitHub Pages.

## Request flow

1. The static appointment form renders Cloudflare Turnstile using the public site key.
2. The browser sends the appointment details and the one-use challenge token to the Supabase Edge Function `cbbs-public-appointment-intake`. The browser still uses only the public Supabase anon/publishable key.
3. The Edge Function accepts requests only from the exact configured website origin.
4. The function derives a keyed HMAC fingerprint from the edge-provided client IP. The raw address is not written to the database.
5. A service-role-only database function enforces ten attempts per IP fingerprint per rolling hour. This check happens before the external challenge verification and before appointment creation.
6. The function validates the Turnstile token using Cloudflare Siteverify and requires both the configured hostname and the `cbbs_appointment_request` action.
7. Only after those checks does the server-side Supabase client call `cbbs_submit_appointment_request`. That RPC still validates the date, contact details, appointment location and published service catalogue, and it snapshots prices from the database.

The direct anonymous/authenticated execution grants on the appointment-creation RPC are revoked. A browser cannot bypass Turnstile by calling the PostgREST RPC directly. The service-role client exists only inside the Supabase Edge Function runtime.

## Rate-limit storage

The database stores a 64-character HMAC fingerprint, a one-hour counter and timestamps in the unexposed `app_private` schema. It does not store raw IP addresses. Stale fingerprints older than 24 hours are removed during subsequent requests. The HMAC key is private to the Edge Function and must not be reused for another application.

The current limit is ten attempts per network address per rolling hour. Requests with no usable proxy-supplied IP fail closed. Before production activation, confirm in the managed Supabase environment that the gateway-provided `cf-connecting-ip`, `x-real-ip` or final `x-forwarded-for` address is the actual client address and cannot be supplied by the browser.

## Configuration still required

Create a Cloudflare Turnstile widget and allow the current GitHub Pages hostname:

- Hostname: `ntandosway7929.github.io`
- Turnstile action: `cbbs_appointment_request`

Add the **public site key** as the GitHub repository Actions variable `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. It is designed to be public and is embedded in the static website at build time.

Set these secrets in the dedicated CBBS Supabase project's Edge Function secrets:

- `TURNSTILE_SECRET_KEY`: the Turnstile secret key.
- `CBBS_ALLOWED_ORIGIN`: `https://ntandosway7929.github.io` (origin only; no path or trailing slash).
- `CBBS_TURNSTILE_EXPECTED_HOSTNAME`: `ntandosway7929.github.io`.
- `CBBS_RATE_LIMIT_HMAC_SECRET`: a newly generated random secret of at least 32 characters.

The Supabase runtime supplies the server-side Supabase context and privileged client. The code uses `@supabase/server`; do not put a service-role/secret API key in GitHub Pages variables, browser code, or source control.

If the site moves to the CBBS custom domain, add that exact hostname to the Turnstile widget and update both origin/hostname secrets before deploying the corresponding static build.

## Deployment order

1. Complete the managed Supabase compatibility and security review for the migration set. Do not apply this migration while the review is still open.
2. Configure the Turnstile widget and the secrets/Actions variable above.
3. Apply the reviewed database migration set to the intended CBBS project.
4. Deploy `cbbs-public-appointment-intake` from this repository using the checked-in `supabase/config.toml`.
5. Test the live flow with a real challenge: success, expired/replayed token, wrong hostname/action, origin rejection, rate limiting, invalid service, short-notice request and database failure.
6. Build the GitHub Pages website with the public Turnstile site key and verify that a successful request appears in the owner queue.

No secret values belong in this document. No migration, Edge Function or website deployment is performed by this source change.
