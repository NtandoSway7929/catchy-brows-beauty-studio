# CBBS first-party session broker

This is a source-only Cloudflare Worker project. The intended first-party admin origin is `https://admin.catchybrowsbeautystudio.co.za`; the public GitHub Pages asset origin is `https://catchybrowsbeautystudio.co.za`. No production Worker, custom domain, production secret or route is deployed yet.


## Public and admin hostname split

- Public customer website: `https://catchybrowsbeautystudio.co.za/` (GitHub Pages apex custom domain).
- Owner dashboard: `https://admin.catchybrowsbeautystudio.co.za/studio/` (the `cbbs-session-broker` Worker custom domain).
- A direct visit to the admin hostname root redirects to `/studio/`.
- A direct visit to any `/studio/*` path on the public apex or `www` host is redirected to the admin hostname, preserving the path, query and fragment.
- On the admin hostname, `/api/*` is handled by this Worker. Other GET/HEAD paths (Studio pages, Next static chunks, images, fonts and other exported assets) are fetched from the fixed apex `ASSET_ORIGIN`.
- The static proxy has a fixed HTTPS origin allowlist, forwards only representation/cache headers, never forwards browser cookies or Authorization, strips any upstream Set-Cookie/CORS headers, and marks responses `X-Robots-Tag: noindex, nofollow, noarchive`.
- The session cookie stays host-only on `admin.catchybrowsbeautystudio.co.za`, `HttpOnly`, `Secure`, `SameSite=Strict` and scoped to `Path=/api`. It is not shared with the public apex or the GitHub Pages origin.

This means GitHub Pages hosts one canonical copy of the static application; the Worker presents the owner workspace on a separate hostname and keeps the authenticated API same-origin. It is not a second Pages project and does not create a browser-to-Supabase fallback.

## Required production bindings

- `APP_ORIGIN=https://admin.catchybrowsbeautystudio.co.za`
- `ASSET_ORIGIN=https://catchybrowsbeautystudio.co.za`
- `SUPABASE_URL`: the dedicated CBBS Supabase project URL.
- `SUPABASE_ANON_KEY`: the Supabase public/anon key, held as a Worker binding (not a browser-injected credential).
- `SESSION_ENCRYPTION_KEY`: a new random 32-byte Worker secret. Never commit it or expose it in build output.

The public Pages build uses `GITHUB_PAGES_BASE_PATH=""` because the apex domain serves from `/`. The export script prefixes image paths only when a non-empty Pages base path is configured.

## Implemented same-origin routes

- \`POST /api/session\`: password sign-in with per-client-IP and per-account token-bucket limits.
- \`GET /api/session\`: inspect the current session and rotate Supabase tokens server-side when required.
- \`DELETE /api/session\`: destroy the local session and make a best-effort Supabase logout request.
- \`GET /api/session/mfa/status\`: read the signed-in caller's minimal owner access status through the dedicated self-status RPC.
- \`GET /api/session/mfa/factors\`: list sanitised factor identifiers, types, statuses and friendly names.
- \`POST /api/session/mfa/factors\`: enrol TOTP only and return one-time setup details to the authenticated user.
- \`POST /api/session/mfa/factors/:id/challenge\`: create an MFA challenge with session and account/factor limits.
- \`POST /api/session/mfa/factors/:id/verify\`: verify a six-digit code, replace the encrypted server-side token pair, then re-check the database owner/MFA status.
- \`DELETE /api/session/mfa/factors/:id\`: remove only an unverified TOTP factor after checking the caller's factor list.

These are fixed handlers, not a generic Auth, REST, PostgREST or RPC proxy. Owner-only database operations remain protected by Supabase RLS and \`cbbs_owner_mfa_status()\`; password sign-in still requires the assigned owner role; TOTP is not required for owner access.

## Implemented authenticated application API

The frontend uses the following same-origin routes in source:

- `GET /api/owner/appointments/pending`: fixed appointment-queue projection for an authenticated owner account.
- `POST /api/owner/rpc/:name`: the Worker accepts only the exact `cbbs_owner_*` functions in `OWNER_RPC_ALLOWLIST`, checks the caller's current database owner-role/access status, and forwards the fixed RPC through the server-held user session.
- `POST /api/customer/rpc/:name`: the Worker accepts only the customer-scoped functions in `CUSTOMER_RPC_ALLOWLIST`; the database RLS policies continue to scope reads/mutations to the authenticated customer.
- `POST /api/customer/register`: server-side Supabase Auth registration with a fixed `/account` confirmation return URL, generic failure messages, origin checks and signup rate limits. It returns no access/refresh token and does not create a session cookie.
- The browser API helper only calls same-origin `/api/*` paths, uses the HttpOnly cookie and never attaches a bearer token or Supabase API key.
- The Studio security page/gate, appointments, reschedules, calendar, agenda, dashboard, customer linking/directory, events, training and notifications workspaces, and customer account page now use the broker client in source.
- Legacy owner/customer session-storage keys are cleared; compatibility helpers no longer read or persist browser-held Supabase sessions.

The owner/customer RPC names are explicit allowlists, not client-selected Supabase URLs, schemas, tables, methods or arbitrary RPCs. Public appointment/event/quote intake remains a separate unauthenticated Edge Function path with its own exact-origin, Turnstile, validation and rate-limit controls. It is not an authenticated browser-token fallback.

**Production boundary:** the GitHub Pages origin does not currently route `/api/*` to this Worker. Therefore the source migration is not yet live. If the same-origin Worker route is absent or unavailable, the frontend reports the secure service as unavailable; it does not fall back to direct Supabase Auth/REST/RPC calls.

## Session and limiter storage

The browser receives an opaque 256-bit session cookie and minimal identity only. Supabase access and refresh tokens are encrypted with AES-256-GCM before storage in one SQLite-backed Durable Object per session. The session-object name is SHA-256 of the cookie value; the raw cookie is not used as the object name or stored in SQLite. The source currently applies a 30-minute idle timeout and a 12-hour absolute lifetime. On session creation, the Durable Object schedules an alarm for the earlier deadline. The idempotent alarm handler rechecks the stored timestamps, reschedules itself if the session remained active, and deletes the encrypted session row and alarm once it expires. The alarm is not rewritten on every request. These are source defaults; production approval of the timeout values remains a release gate. Limiter keys are spread over a fixed 256-shard namespace to avoid creating a Durable Object for every arbitrary email address or IP encountered by the public sign-in endpoint.

A second SQLite-backed Durable Object namespace enforces strict token-bucket limits. Cloudflare's lightweight Workers Rate Limiting binding is eventually consistent; Durable Objects are used here because a strict shared decision is needed for authentication and MFA attempts. The HMAC digest selects one of 256 stable Durable Object shards, and the full digest is the row key within that shard. A single SQLite upsert refills and consumes a token atomically.

The existing 32-byte session secret is used as HKDF input to derive a separate HMAC key for limiter identifiers. The limiter stores only HMAC bucket keys, token counts and timestamps. Raw IP addresses, account emails, user IDs, factor IDs and session cookie values are not stored in limiter object names or SQLite. The HMAC key is domain-separated from the AES-GCM encryption key. Rows are pruned after their buckets would have fully refilled, using an indexed idle-expiry sweep.

### Initial policies

| Operation | Scope | Burst capacity | Refill |
|---|---|---:|---:|
| Password sign-in | Client IP | 12 | 1 token / 75 seconds |
| Password sign-in | Normalised account email | 6 | 1 token / 150 seconds |
| Read MFA status | Session | 60 | 1 token / second |
| List MFA factors | Session | 30 | 1 token / 2 seconds |
| Enrol TOTP | Session and user | 3 each | 1 token / 20 minutes |
| Create MFA challenge | Session, user and factor | 8 each | 1 token / minute |
| Verify TOTP | Session, user and factor | 5 each | 1 token / 5 minutes |
| Remove pending factor | Session and user | 5 each | 1 token / hour |

A depleted bucket returns HTTP 429 and a \`Retry-After\` header. If the limiter cannot be reached or its storage operation fails, sign-in/MFA operations fail closed with HTTP 503. These are starting safeguards, not a final abuse policy; account-level throttling can temporarily prevent a legitimate user from signing in after repeated attempts, so thresholds and false-positive handling must be reviewed before production.

Rate-gate and session Durable Objects are both resolved through the EU jurisdiction namespace in the deployed Worker. Cloudflare's EU jurisdiction constrains where the Durable Objects run and persist data, not where the front-door Worker receives requests. This is cross-border processing and remains subject to the CBBS POPIA section 72 assessment and required contractual safeguards. Local \`workerd\` cannot simulate jurisdiction restrictions, so its tests inject unpinned local namespaces and do not prove EU residency.

## Local development and checks

Use Node.js 22.19.0 or later.

\`\`\`sh
npm install
npm run check
npm run dev
\`\`\`

The project uses Cloudflare's \`cf\` CLI and \`cloudflare.config.ts\`; do not add a Wrangler configuration. \`npm run build\` runs \`cf build\` only. There is intentionally no deploy script or production deployment workflow.

Tests run in the local Workers runtime with Cloudflare's Vitest integration. Supabase requests are mocked; tests do not make external network calls or require a Cloudflare account.

## Production configuration intentionally omitted

The source configuration intentionally leaves these production values empty:

- \`APP_ORIGIN\` (set to the admin hostname only at the approved Worker release).
- \`ASSET_ORIGIN\` (set to the public apex Pages origin).
- \`SUPABASE_URL\`
- \`SUPABASE_ANON_KEY\`

The required \`SESSION_ENCRYPTION_KEY\` secret has no value configured. Generate a random 32-byte key only during an approved secret-provisioning step. Never put the key in Git, a build variable, a command argument or a log.

No hostname, custom domain, Worker route, cron trigger, \`workers.dev\` URL, DNS record, Cloudflare secret, Supabase production setting or live user data is provisioned by this repository change.

## Remaining release gates

1. Confirm CBBS domain ownership, custom-domain DNS, TLS and GitHub Pages origin behavior. Keep the existing GitHub Pages frontend as the source of truth unless a separately approved hosting decision changes that.
2. Complete the POPIA section 72 cross-border assessment for Supabase EU and both Cloudflare EU Durable Object namespaces, including subprocessors, contracts, retention, data-subject handling and breach response.
3. Review token-bucket thresholds under synthetic load and real operational assumptions; add structured monitoring/alerts for 429/503 outcomes without logging identifiers or credentials.
4. Complete threat modelling, security review, dependency/lockfile policy, key rotation and recovery procedures, operational alerting, backups/restore and incident response.
5. Activate the CBBS Cloudflare zone only after preserving and verifying every existing HostAfrica service record; attach the Worker custom domain `admin.catchybrowsbeautystudio.co.za` and deploy it with the production bindings above. The Worker serves static admin pages/assets from the apex Pages origin and handles `/api/*` itself. The Studio security page, access gate and authenticated owner/customer screens already use the allowlisted broker API in source; they will remain unavailable until this route is connected.
6. Complete deployed browser-level tests for the existing owner/customer allowlisted routes, cookie scope/expiry, sign-in, refresh-token rotation, sign-out, CSRF/origin rejection and owner/customer isolation. Do not add a generic Supabase/PostgREST/RPC proxy or direct-browser fallback.
7. Preserve \`cbbs_owner_mfa_status()\`, the assigned owner role and database RLS as the authoritative owner-access boundary before enabling owner-only handlers.
8. Implement customer/owner separation, verified-email linking, session revocation and expiry behavior end to end.
9. Validate concurrency and refresh-token rotation under real load, plus browser-level cookie, CSRF, XSS, account takeover and session fixation tests.
10. Verify GitHub Pages' sensitive-transaction warning against the final topology and obtain an explicit security acceptance decision before transmitting passwords through this architecture.
11. Deploy only after the custom domain, secret, privacy, operational and end-to-end release gates have been approved.

## Known limitations

- The frontend source is migrated to the Worker route contract, but the live site is not connected because the CBBS first-party domain, Worker deployment and `/api/*` route are not configured.
- The public appointment/event/quote intake forms continue to call their separately protected public Edge Functions; this is not an authenticated Auth/REST/RPC fallback.
- Login/MFA rate limits have local concurrency and HTTP behavior tests; thresholds still require an operational review and the rate gate has not been load-tested against a deployed Cloudflare account.
- The GitHub Pages sensitive-transaction warning requires an explicit security review before sending passwords through the proposed topology.
- Session refresh uses a short SQLite lease to reduce parallel refresh-token reuse. A failed provider 5xx/network operation releases the lease; invalid/revoked refresh credentials clear the local session.
- Logout destroys the local server-side session first; provider logout is best-effort.
- The configured origin and Supabase values are intentionally blank, so the Worker fails closed outside the test environment.

The session cookie is host-only (no \`Domain\` attribute), \`Secure\`, \`HttpOnly\`, \`SameSite=Strict\` and scoped to \`Path=/api\`. Responses use \`Cache-Control: no-store\`, and the Worker does not expose permissive CORS.
