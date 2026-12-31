# CBBS browser session storage hardening

## Change

The browser now stores both Supabase authentication sessions in tab-scoped `sessionStorage` through one shared module:

- Owner session: `cbbs.owner.session.v1`
- Customer session: `cbbs.customer.session.v1`

The migration reads only these two known legacy keys from `localStorage`. If a valid token pair exists and no tab-scoped copy exists, it copies that session into `sessionStorage`, then removes the persistent key. Unrelated website storage is untouched. Sign-out and invalid-session cleanup remove both the new and legacy copies.

Owner pages, the shared studio MFA gate, owner MFA setup, and the customer account page use the shared helper. Their existing Supabase Auth calls, token refresh behaviour, owner MFA checks, database RLS policies, and RPC authorization remain unchanged.

## Security effect and limitations

This reduces token persistence beyond the current browser tab and avoids ordinary cross-tab sharing. Users may need to sign in separately in another tab. Browsers can restore a tab's session as part of session recovery, so this should not be treated as a guaranteed wipe on every tab close.

**This does not protect tokens from XSS.** JavaScript executing on the CBBS website can still read `sessionStorage` and use the bearer tokens while the tab is active. It also does not make the browser a trusted security boundary, replace MFA, change database authorization, or protect against a compromised device or browser extension.

The code remains a static GitHub Pages frontend. Static pages cannot issue a server-managed `HttpOnly` authentication cookie or securely retain refresh tokens outside browser JavaScript.

## Required longer-term architecture

A stronger session design requires serving CBBS from a CBBS-controlled HTTPS domain and placing a backend-for-frontend (BFF) on the same site, for example an authenticated API host under that domain. The BFF should:

1. Keep Supabase access and refresh tokens server-side, preferably in an encrypted server-side session store keyed by a random opaque session ID.
2. Give the browser only a `Secure`, `HttpOnly`, appropriately `SameSite` cookie; never return Supabase tokens to browser JavaScript.
3. Enforce exact allowed origins, credentialed CORS, CSRF protections, session rotation, logout/revocation, and short idle/absolute expiry.
4. Verify the authenticated user's identity and AAL2 before owner operations, while retaining the database's existing RLS and owner-only RPC checks.
5. Proxy only an explicit allowlist of required CBBS operations. It must not expose a generic URL proxy or use a Supabase service-role key as a substitute for user authorization.

That architecture cannot be attached securely to the current `github.io` origin using a cookie issued by an unrelated Swayphics domain. CBBS's own domain and DNS must be available, the frontend must be served from that first-party domain, and the BFF's deployment and secret configuration must be separately reviewed before activation.

## Next architecture stage

The stronger solution is a first-party HTTPS domain plus a Cloudflare backend-for-frontend (BFF), with server-managed session tokens and an HttpOnly cookie. See [the CBBS first-party session-broker architecture decision](./CBBS-FIRST-PARTY-SESSION-BROKER-ADR.md) for the proposed same-host Worker route, EU-restricted Durable Object storage, domain transition sequence, cost boundaries and release tests.

## Validation checklist

- [ ] Build and lint the GitHub Pages static export.
- [ ] Confirm all owner session consumers import the shared owner session helper.
- [ ] Confirm the customer account uses the shared customer session helper.
- [ ] Confirm no owner or customer component writes an authentication token to `localStorage`.
- [ ] In a browser, verify a valid legacy session migrates to `sessionStorage` and its old `localStorage` key is removed.
- [ ] Verify a new sign-in writes only to `sessionStorage`.
- [ ] Verify sign-out removes both current and legacy keys.
- [ ] Verify an independent tab requires its own sign-in and that the MFA gate still blocks AAL1 sessions.
- [ ] Do not consider this interim change an XSS mitigation or production release approval.
