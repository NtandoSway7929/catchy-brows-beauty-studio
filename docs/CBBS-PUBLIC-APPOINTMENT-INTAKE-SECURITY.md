# CBBS public appointment intake security

**Status:** Implemented in the draft source branch only. Not deployed to the managed Supabase project or GitHub Pages.

## Request flow

1. The static appointment form renders Cloudflare Turnstile using the public site key.
2. The browser sends the appointment details and the one-use challenge token to the Supabase Edge Function `cbbs-public-appointment-intake`. The browser still uses only the public Supabase anon/publishable key.
3. The Edge Function accepts browser requests only from the exact configured website origin. This is an additional browser-origin restriction, not an authentication mechanism.
4. The function validates the Turnstile token through Cloudflare Siteverify and requires the expected hostname and `cbbs_appointment_request` action. Tokens are short-lived and single-use, so a fresh challenge is required for every retry.
5. Only after successful challenge verification does the function derive a keyed HMAC fingerprint from the Supabase ingress `cf-connecting-ip` header and call a service-role-only database rate limiter. The raw address is never written to the database.
6. The database allows ten successfully verified appointment submissions per HMAC fingerprint per rolling hour. Invalid tokens do not consume the database allowance.
7. Only after those checks does the server-side Supabase client call `cbbs_submit_appointment_request`. That RPC still validates the date, contact details, appointment location and published service catalogue, and snapshots prices from the database.

The direct anonymous/authenticated execution grants on the appointment-creation RPC are revoked. A browser cannot bypass Turnstile by calling the PostgREST RPC directly. The service-role client exists only inside the Supabase Edge Function runtime.

## Rate-limit storage

The database stores a 64-character HMAC fingerprint, a one-hour counter and timestamps in the unexposed `app_private` schema. It does not store raw IP addresses. Stale fingerprints older than 24 hours are removed during subsequent requests. The HMAC key is private to the Edge Function and must not be reused for another application.

Cloudflare Siteverify receives the challenge token and the visitor IP as part of verification. The database stores only the keyed HMAC fingerprint, not the raw IP. Treat this fingerprint as pseudonymous personal information rather than anonymous data, document the Cloudflare verification step in CBBS's privacy notice/data-flow register, and confirm the applicable privacy and cross-border processing position before activation.

The current limit is ten verified submissions per network address per rolling hour. Requests with no usable `cf-connecting-ip` value fail closed. The handler deliberately does not fall back to `x-real-ip` or `x-forwarded-for`, because caller-supplied forwarded headers are not safe rate-limit identities. Verify the header seen by a real hosted Supabase Edge Function before launch; if it is absent or differs from the visitor address, keep online appointment submission disabled until a trustworthy proxy identity is available.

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

The Supabase runtime supplies the server-side Supabase context and privileged client. The code uses `@supabase/server@1.10.0`; do not put a service-role/secret API key in GitHub Pages variables, browser code, or source control.

If the site moves to the CBBS custom domain, add that exact hostname to the Turnstile widget and update both origin/hostname secrets before deploying the corresponding static build.

## Deployment order

1. Complete the managed Supabase compatibility and security review for the migration set. Do not apply this migration while the review is still open.
2. Configure the Turnstile widget and the secrets/Actions variable above.
3. Apply the reviewed database migration set to the intended CBBS project.
4. Deploy `cbbs-public-appointment-intake` from this repository using the checked-in `supabase/config.toml`.
5. Test the live flow with a real challenge: success, expired/replayed token, wrong hostname/action, origin rejection, rate limiting, invalid service, short-notice request and database failure.
6. Confirm the hosted `cf-connecting-ip` value, then build the GitHub Pages website with the public Turnstile site key and verify that a successful request appears in the owner queue.

No secret values belong in this document. No migration, Edge Function or website deployment is performed by this source change.
