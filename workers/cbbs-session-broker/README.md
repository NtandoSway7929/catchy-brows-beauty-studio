# CBBS first-party session broker

This is a source-only Cloudflare Worker project. It is not connected to a production hostname, deployed Worker, Supabase project, or the GitHub Pages frontend.

## Scope in this milestone

The Worker implements only three same-origin routes:

- \`POST /api/session\`: password sign-in against the configured Supabase Auth endpoint.
- \`GET /api/session\`: inspect the current session and rotate Supabase tokens server-side when required.
- \`DELETE /api/session\`: destroy the local session and make a best-effort Supabase logout request.

The browser receives an opaque 256-bit cookie and the minimal user identity only. Supabase access and refresh tokens are encrypted with AES-256-GCM before storage in one SQLite-backed Durable Object per session. The object ID is derived from SHA-256 of the cookie value; the raw cookie is not used as the object name or stored in SQLite.

The Durable Object namespace is restricted to the EU jurisdiction. This constrains where the Durable Object runs and stores data, not where the front-door Worker receives requests. It is a cross-border data-processing design and still requires the CBBS POPIA section 72 assessment and the appropriate contractual safeguards before live data is processed.

## Local development and checks

Use Node.js 22.19.0 or later, matching the pinned Cloudflare CLI requirement.

\`\`\`sh
npm install
npm run check
npm run dev
\`\`\`

The project uses Cloudflare's \`cf\` CLI and \`cloudflare.config.ts\`; do not add a Wrangler configuration to this new project. \`npm run build\` runs \`cf build\` only. There is intentionally no deploy script or production deployment workflow.

Tests run in the local Workers runtime with Cloudflare's Vitest integration. Supabase requests are mocked; tests do not make network calls or require a Cloudflare account. Local `workerd` does not implement Durable Object jurisdiction restrictions, so the test harness injects an unpinned local namespace. The deployed Worker handler itself always resolves sessions through `jurisdiction("eu")`; local tests do not prove or simulate EU data residency.

## Configuration intentionally not supplied

The source configuration contains empty values for:

- \`APP_ORIGIN\`
- \`SUPABASE_URL\`
- \`SUPABASE_ANON_KEY\`

The required \`SESSION_ENCRYPTION_KEY\` secret has no value configured. Generate a random 32-byte key only during an approved secret-provisioning step. Never put the key in Git, a build variable, a command argument, or a log.

No hostname, custom domain, fetch route, cron trigger, \`workers.dev\` URL, DNS record, Durable Object binding outside the Worker export, Cloudflare secret, or Supabase production setting is provisioned by this repository change.

## Security boundaries and release gates

This milestone does **not** make the Worker production-ready and does not connect the website to it.

Before production use, the following work remains mandatory:

1. Confirm CBBS domain ownership, custom-domain DNS, TLS and GitHub Pages origin behavior. Keep the existing GitHub Pages frontend as the source of truth unless a separately approved hosting decision changes that.
2. Complete the POPIA section 72 cross-border assessment for Supabase EU and the Cloudflare EU Durable Object, including subprocessors, contracts, retention, data-subject handling and breach response.
3. Review rate-limit thresholds, test load and abuse-response handling; enable structured monitoring/alerts for 429 and 503 outcomes without logging identifiers or credentials.
4. Complete threat modelling, security review, dependency/lockfile policy, key rotation and recovery procedures, operational alerting, backups/restore and incident response.
5. Migrate every required frontend authentication and owner/customer data operation to explicit allowlisted Worker handlers. No generic Supabase/PostgREST/RPC proxy is provided.
6. Add the owner MFA factor-management flow and preserve the existing \`cbbs_owner_mfa_status()\` AAL2 check before enabling any owner-only handler. A successful password sign-in by itself is not studio-owner authorization.
7. Implement customer/owner separation, verified-email linking, session revocation and expiry behavior end to end.
8. Validate concurrency and refresh-token rotation under real load, plus browser-level cookie, CSRF, XSS, account takeover and session fixation tests.
9. Verify the GitHub Pages sensitive-transaction warning against the final topology and obtain an explicit security acceptance decision before transmitting passwords through this architecture.
10. Deploy only after the custom domain, secret, privacy, operational and end-to-end release gates have been approved.

The cookie is host-only (no \`Domain\` attribute), \`Secure\`, \`HttpOnly\`, \`SameSite=Strict\`, and scoped to \`Path=/api\`. The Worker returns no CORS allow-origin header and rejects mismatched origins for sign-in/sign-out. Responses use \`Cache-Control: no-store\`.

## Known limitations

- Rate limiting is implemented using strict SQLite-backed Durable Object token buckets. Its production behavior, thresholds, observability and cost still require review under synthetic load before a public route is attached.
- The Worker has allowlisted TOTP enrolment, factor listing, challenge, verification, pending-factor removal and owner-status routes, but the GitHub Pages frontend still calls Supabase directly. Do not claim that the browser migration is complete.
- Existing frontend components still call Supabase directly. Do not change their auth/session behavior until the remaining data routes and the complete browser integration are designed and tested.
- Session refresh uses a short SQLite lease to avoid parallel refresh-token reuse. A failed provider 5xx/network operation is retried after the lease is released; invalid/revoked refresh credentials clear the local session.
- Logout always destroys the local server-side session first; upstream provider logout is best-effort.
- The configured origin and Supabase values are intentionally blank, so the Worker fails closed outside the test environment.
- Rate-gate objects are also EU-jurisdiction constrained in production. As with session storage, that is cross-border processing and must be covered by the POPIA assessment. Local `workerd` tests use the unpinned test namespace and cannot prove EU residency.
