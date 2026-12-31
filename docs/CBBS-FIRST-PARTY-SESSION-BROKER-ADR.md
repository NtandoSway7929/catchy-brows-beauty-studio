# CBBS first-party domain and server-managed session broker

**Status:** Proposed architecture; not approved for production  
**Decision recorded:** 2026-12-28  
**Applies to:** Catchy Brows Beauty Studio (CBBS) only

## 1. Decision and constraints

The next authentication architecture should:

- Keep the CBBS GitHub repository as the only frontend source of truth and retain the existing GitHub Pages static site as the initial frontend origin.
- Move the public site from the current `github.io/catchy-brows-beauty-studio/` URL to a CBBS-controlled HTTPS custom domain before issuing production browser sessions.
- Put the authentication backend-for-frontend (BFF) on a Cloudflare Worker route for the same first-party host and the `/api/*` path.
- Keep Supabase Auth and PostgreSQL as the identity and application-data systems. Do not replace RLS or owner-only database authorization.
- Keep all Supabase access and refresh tokens on the server. The browser receives only an opaque, random session cookie.
- Use a SQLite-backed Cloudflare Durable Object for each session, restricted to the EU jurisdiction. Do not use Workers KV as the authoritative session store.
- Keep the initial deployment disabled until domain ownership, DNS, deployment, security, data-protection and cost gates are completed.

This is a proposed architecture, not an assertion that the target domain has been registered or that production hosting is configured.

## 2. Domain and account findings

Read-only checks on 2026-12-28 found:

- The connected Cloudflare account has an active `swayphics.co.za` zone. It does not currently contain a `catchybrowsbeautystudio.co.za` zone.
- The account's Cloudflare Pages project list did not contain a CBBS project.
- The account's Worker list did not contain a CBBS session broker.
- The current Pages build uses the GitHub Pages project base path `/catchy-brows-beauty-studio`.

The preferred CBBS domain recorded in project planning is `catchybrowsbeautystudio.co.za`. I could not confirm whether it is currently registered, available, or owned by CBBS. The absence of this domain from the connected Cloudflare account proves only that it is not currently configured there; it does not establish its registry status.

The .CO.ZA registry operator provides a WHOIS lookup and states that registrations must be made through an accredited registrar:
- [ZARC WHOIS lookup](https://whois.registry.net.za/)
- [ZARC domain registration information](https://api.registry.net.za/content.php?contentid=177&gen=1&title=Co.Za)

**Do not register, transfer, delegate nameservers, or alter DNS until the exact domain and existing DNS records have been verified.** In particular, preserve existing MX, SPF, DKIM, DMARC, CAA, TXT and verification records if the domain already carries email or other services.

## 3. Recommended traffic and cookie architecture

### 3.1 Request routing

Use the CBBS custom domain as the canonical site origin. Configure the existing static GitHub Pages site on that domain after the custom-domain and static-export changes are prepared.

Once the domain is an active Cloudflare zone and its web DNS record is proxied, create a path-specific Worker route:

`catchybrowsbeautystudio.co.za/api/*`

Requests outside `/api/*` continue to the existing GitHub Pages origin. Requests under `/api/*` are intercepted by the session-broker Worker and are not forwarded to GitHub Pages.

This uses a **Worker Route**, not a Worker Custom Domain: Cloudflare recommends Routes when the Worker runs in front of an existing origin. Routes require an active zone and a proxied DNS record. See [Cloudflare Workers Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/) and [Routes versus Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/).

The repository's GitHub Pages custom-domain setup must be completed before switching DNS. GitHub's current guidance recommends verifying and adding the custom domain in repository Pages settings before DNS configuration, supports apex and `www` domains, and warns against wildcard records. See [GitHub Pages custom domains](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/about-custom-domains-and-github-pages) and [DNS configuration](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site).

### 3.2 Cookie contract

The Worker will issue a cookie similar to:

`Set-Cookie: __Secure-cbbs_session=<256-bit-random-opaque-id>; Secure; HttpOnly; SameSite=Strict; Path=/api; Max-Age=<approved-lifetime>`

Cookie requirements:

- No `Domain` attribute: the cookie is host-only.
- `Secure`: HTTPS only.
- `HttpOnly`: browser JavaScript cannot read the cookie.
- `SameSite=Strict`: do not send the cookie in cross-site request contexts.
- `Path=/api`: the cookie is sent to the Worker API route, not to ordinary GitHub Pages document, image, script or stylesheet paths.
- The cookie contains no JWT, refresh token, customer data or user identity.

The Worker must return `Cache-Control: no-store` on authentication and session-bound API responses. It must never include the cookie value or stored Supabase tokens in a JSON response, error message or log.

### 3.3 Server-side session storage

Use one SQLite-backed Durable Object instance per session:

1. Generate a cryptographically random 256-bit opaque session ID on successful sign-in.
2. Hash the opaque ID with SHA-256 before deriving the Durable Object ID. Never use the raw cookie value as a logged or stored object name.
3. Store the Supabase access token, refresh token, user ID, current assurance level, creation time, last-activity time and absolute expiry in the session's SQLite store.
4. Encrypt the stored token payload with AES-256-GCM using a dedicated Worker secret. Use a fresh random nonce for every encryption operation.
5. Serialize refresh-token rotation for the session so simultaneous browser requests cannot race and overwrite a newer refresh token with an older one.
6. Revoke the Supabase session on explicit sign-out when possible, then delete the stored session and expire the cookie. Expired, malformed or undecryptable session data must fail closed.
7. Enforce both idle and absolute session expiry. The current source defaults are a 30-minute idle timeout and a 12-hour absolute lifetime; these values are not approved for production until the owner signs off. Each session schedules a Durable Object alarm at the earlier deadline. The idempotent alarm handler re-reads the timestamps, reschedules if activity moved the idle deadline, and deletes the encrypted row and alarm after expiry. The alarm is not rewritten on every request.

The Durable Object namespace should be restricted to the `eu` jurisdiction. Cloudflare currently documents EU, US and FedRAMP jurisdiction restrictions. Its Africa location hint is not a guarantee and Cloudflare's current documentation says Durable Objects do not currently spawn in Africa. The selected EU jurisdiction gives a known region, consistent with the existing Supabase project in `eu-west-1`, but it is still cross-border processing and must be included in the POPIA section 72 assessment.

Sources:
- [Durable Object data location and jurisdiction](https://developers.cloudflare.com/durable-objects/reference/data-location/)
- [Durable Object SQLite storage and pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

## 4. Authentication and application API contract

The Worker must expose explicit handlers, not a general-purpose Supabase/PostgREST proxy.

### Authentication and registration endpoints (implemented in source)

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/session` | POST | Password sign-in; creates the opaque HttpOnly session cookie. |
| `/api/session` | GET | Return minimal account identity; never return Supabase tokens. |
| `/api/session` | DELETE | Destroy the server-side session, best-effort provider logout and expire the cookie. |
| `/api/session/mfa/status` | GET | Read the caller's own owner/AAL status. |
| `/api/session/mfa/factors` | GET | List sanitised MFA factor metadata. |
| `/api/session/mfa/factors` | POST | Enrol TOTP and return one-time QR/setup material only for that flow. |
| `/api/session/mfa/factors/:id/challenge` | POST | Create a challenge for a valid factor ID. |
| `/api/session/mfa/factors/:id/verify` | POST | Verify TOTP, replace encrypted server-side tokens and re-check owner/AAL status. |
| `/api/session/mfa/factors/:id` | DELETE | Remove only an unverified TOTP factor. |
| `/api/customer/register` | POST | Register a customer with a fixed CBBS account confirmation return URL; no tokens or session cookie are returned. |

### Authenticated application endpoints (implemented in source)

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/owner/appointments/pending` | GET | Fixed owner appointment-queue projection; requires AAL2 owner status. |
| `/api/owner/rpc/:name` | POST | Exact allowlist of owner RPCs; each request re-checks the owner role and AAL2 before forwarding. |
| `/api/customer/rpc/:name` | POST | Exact allowlist of customer-scoped RPCs; database RLS remains authoritative for customer ownership. |

The browser uses these relative same-origin endpoints through `web/src/lib/cbbs-api.ts`. It sends the HttpOnly cookie automatically and does not attach Supabase bearer tokens or a Supabase API key. Legacy browser session keys are cleared by `web/src/lib/browser-session.ts`.

The Worker has no general REST/PostgREST/RPC proxy. Owner and customer route names are matched against separate fixed allowlists; the client cannot choose an upstream URL, schema, table, method or arbitrary RPC.

An AAL1/pre-auth session may use only the minimum authentication and MFA-enrolment operations needed to reach AAL2. It must not read customer or studio data. Owner workspace operations require the server-side session to reach AAL2 and the database owner-status RPC to confirm both the owner role and access grant. TOTP enrolment must not grant the owner role; owner provisioning remains a separate administrator-controlled operation.

Customer sessions remain distinct from owner sessions. They may access only the existing customer-scoped operations for the authenticated user linked to a verified customer record.

### Application API operations

- The source migration replaces authenticated browser calls to Supabase Auth/REST/RPC in the Studio security page, shared Studio gate, appointment queue, reschedule queue, calendar, confirmed agenda, operational dashboard, customer linking/directory, event workspace, training workspace, notification inbox/backlog/channel review and customer account page.
- The owner route uses the exact `OWNER_RPC_ALLOWLIST`, requires a valid cookie session, checks owner+AAL2 status on every call and then forwards a fixed Supabase RPC with the server-held user token.
- The customer route uses the separate `CUSTOMER_RPC_ALLOWLIST`; customer RLS and account-linking restrictions remain authoritative.
- Public appointment/event/quote Edge Function calls remain separate public intake endpoints and retain their own origin, Turnstile, validation and rate-limit controls.
- The Worker attaches the stored user access token server-side and calls Supabase using the public anon key. RLS and existing owner-only RPC checks remain authoritative.
- Never accept a client-supplied Supabase URL, schema, table name, method or arbitrary upstream URL.
- Do not add a service-role key to the browser. Do not use a service-role key in the BFF as a shortcut around RLS.
- The browser never silently falls back to direct authenticated Supabase calls. If the Worker route is missing or unavailable, authenticated workspaces remain blocked.

The owner/customer frontend migration is implemented in source; production deployment and browser-level end-to-end verification remain release gates.

## 5. Request security controls

- Same-origin requests only; reject unexpected `Origin` values on unsafe methods.
- Reject cross-site request contexts for state-changing operations and require JSON content types where appropriate.
- No wildcard CORS. The recommended same-origin Worker route should not need CORS.
- Apply rate limits to password sign-in, TOTP challenge/verification and other abuse-sensitive endpoints.
- Use strict request-size limits, schema validation and explicit method/path allowlists.
- Never log passwords, OTPs, cookie values, access tokens, refresh tokens, QR setup secrets or raw authentication responses.
- Use generic authentication failure messages that do not disclose whether an email address exists.
- Rotate session identifiers on authentication and privilege elevation; invalidate the prior session.
- Preserve database RLS, owner AAL2 predicate, audited owner RPCs, customer-link verification and current data minimisation.
- Treat XSS as an ongoing risk: HttpOnly prevents token/cookie reads by page JavaScript, but malicious JavaScript can still attempt authenticated actions through the browser. Continue CSP, dependency, input/output and content-security controls.

GitHub's own documentation cautions that GitHub Pages should not be used for sensitive transactions such as sending passwords or credit-card numbers. The proposed separation sends credential submissions to the dedicated Worker API route rather than a GitHub Pages endpoint, and scopes the cookie to `/api`. This distinction and the residual risk must be reviewed before production. If the review determines that a GitHub Pages-hosted login interface is not acceptable, stop and present a hosting decision using the same GitHub repository as the single source of frontend code; do not silently move the project to another frontend source.

Source: [GitHub Pages HTTPS and security guidance](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https).

## 6. Free-tier and data-location limits

Cloudflare's Durable Objects documentation, last updated 2026-12-23, states that SQLite-backed Durable Objects are available on Workers Free. Published Free allowances include:

- 100,000 requests per day;
- 13,000 GB-seconds of duration per day;
- 5 million SQLite rows read per day;
- 100,000 SQLite rows written per day;
- 5 GB total SQLite stored data.

Exceeding a Free limit can cause further Durable Object operations to fail until limits reset. The broker must fail closed and display a service-unavailable state; it must not bypass server-side session checks. Confirm current account plan and usage alerts before activation. Do not add a paid plan or billing commitment without separate approval.

The storage jurisdiction is EU, not South Africa. Cloudflare Worker execution and access to the session object may still occur from other Cloudflare locations. Document the relevant operator/subprocessor, data flows, access and transfer conditions in the existing CBBS POPIA assessment before handling live customer or owner sessions.

## 7. GitHub Pages build and domain transition

The current build uses `basePath: "/catchy-brows-beauty-studio"`. A custom apex-domain deployment serves the app from `/`, so the build configuration must support two tested targets without creating separate frontend sources:

- Existing GitHub Pages project URL: retain its current base path for the existing deployment until cutover.
- CBBS custom domain: keep static export enabled but omit the project base path and set the public site URL to the exact HTTPS custom domain.

The custom-domain build must also update the configured Turnstile expected hostname and exact allowed website origin. The intake Edge Functions must continue to reject unknown origins and hostnames.

Suggested release sequence:

1. Verify domain status and registrant control through an accredited registrar/registry lookup.
2. Inventory and preserve all existing DNS and mail records.
3. Add and verify the GitHub Pages custom domain in repository settings.
4. Add the domain as its own Cloudflare zone and validate nameserver ownership/delegation; do not change nameservers until the full DNS import is checked.
5. Set GitHub Pages custom-domain DNS values. Initially validate the site and GitHub HTTPS certificate without the Worker route.
6. Build and publish the custom-domain static export with no project base path. Verify all assets, routes, booking links, Auth redirects and Turnstile configuration.
7. Enable proxying for the web host and add the path-specific `/api/*` Worker route.
8. The source already points authenticated owner/customer screens at the BFF routes and clears legacy browser token keys. Deploy only after Worker build/runtime tests, allowlist/MFA tests, RLS checks and security review pass.
9. After cutover, verify that old GitHub Pages sessions cannot be reused and require fresh sign-in on the CBBS first-party origin.
10. Re-run hosted end-to-end smoke tests, rollback tests, POPIA documentation and backup/recovery checks.

## 8. Required automated and hosted tests

- Worker route receives `/api/*`; static site paths still reach GitHub Pages.
- Cookie flags, host-only scope and `Path=/api` are correct. No cookie is forwarded to normal static document or asset paths.
- No access or refresh token is exposed through any browser response, storage API, HTML, source map, URL or log.
- Session payloads are encrypted at rest; invalid ciphertext and invalid session IDs fail closed.
- Idle and absolute expiry are enforced on reads and by scheduled Durable Object alarms; expired rows are removed even when the browser never returns.
- Synthetic tests cover idle expiry, absolute expiry, alarm scheduling/rescheduling/cleanup, corrupted ciphertext rejection, and concurrent refresh-token rotation. These tests run in the local Workers runtime and do not replace deployed browser-level testing.
- AAL1 cannot access any owner/customer data operation. AAL2 owner and verified customer flows work only within their existing database boundaries.
- An authenticated non-owner cannot become an owner through sign-in, TOTP enrolment or a browser-controlled request.
- Exact-origin, CSRF, content-type, request-size, rate-limit and allowlist controls reject invalid requests.
- Arbitrary upstream URLs, PostgREST paths, table names and RPC names cannot be supplied by the browser.
- Free-tier quota exhaustion fails closed without falling back to browser JWT storage.
- Test with synthetic users and synthetic records first. Do not use real CBBS customer data for local or Preview tests.

## 9. Current implementation boundary

No code or production infrastructure was changed by this architecture review:

- No domain was registered, purchased or transferred.
- No Cloudflare zone, Worker, Durable Object namespace, route, secret or billing setting was created or changed.
- No DNS, nameserver, mail record or GitHub Pages custom-domain setting was changed.
- No Supabase schema, Auth setting, token, session or data was changed.
- No GitHub Pages deployment was performed.

PR #25 remains draft and unmerged. Subsequent source-only implementation work added the session-vault alarm cleanup and synthetic tests. A live read-only catalog check also confirmed all 43 owner RPCs and 2 customer RPCs in the Worker allowlists exist exactly once, are authenticated-executable but not anon-executable, are SECURITY DEFINER, contain a detected identity/owner guard, and pin `search_path` to `pg_catalog`.

**Current next milestone:** close the production gates before activating the broker: verify the separately controlled CBBS Cloudflare account and domain, complete POPIA section 72/data-transfer review, approve session lifetime defaults, configure secrets through an approved secure process, deploy the Worker and `/api/*` route, and complete real HTTPS browser E2E and rollback tests. Until then, authenticated screens remain intentionally unavailable and no owner identity should be provisioned.
