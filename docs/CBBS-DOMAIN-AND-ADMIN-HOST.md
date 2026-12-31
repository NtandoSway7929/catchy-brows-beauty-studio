# CBBS public domain and admin hostname release plan

**Public site:** `https://catchybrowsbeautystudio.co.za/`  
**Owner dashboard:** `https://admin.catchybrowsbeautystudio.co.za/studio/`  
**Repository:** `NtandoSway7929/catchy-brows-beauty-studio`  
**Hosting:** GitHub Pages for the public apex; the dedicated CBBS Cloudflare Worker for the admin hostname and its same-origin API.

## Target architecture

| Hostname | Responsibility | Hosting |
|---|---|---|
| `catchybrowsbeautystudio.co.za` | Public customer website, service pages, booking and enquiries | GitHub Pages |
| `www.catchybrowsbeautystudio.co.za` | Redirect/canonical alias to the apex | GitHub Pages DNS configuration |
| `admin.catchybrowsbeautystudio.co.za` | Owner dashboard, workspace pages, secure sign-in/MFA and `/api/*` | CBBS `cbbs-session-broker` Worker custom domain |

GitHub Pages permits one custom domain per Pages site. This repository therefore uses the apex as its Pages domain. The admin hostname is not configured as a second custom domain on the same Pages site. Instead, the Worker serves static admin paths and assets from the public apex Pages origin while handling `/api/*` itself. This keeps session cookies and API requests on the admin origin.

## GitHub Pages build changes

The static export now supports `GITHUB_PAGES_BASE_PATH`. Production uses an empty value because the apex hostname serves from `/`, not from `/catchy-brows-beauty-studio/`. The build sets `NEXT_PUBLIC_SITE_URL=https://catchybrowsbeautystudio.co.za`. The Pages export script prefixes image paths only when a non-empty base path is explicitly configured.

The Studio auth gate redirects any direct `/studio/*` visit on the public apex or `www` host to the admin hostname, preserving the requested path, query and fragment.

## Admin Worker behaviour

The session-broker Worker routes `/api/*` to its existing fixed handlers and allowlists. For other GET/HEAD paths it fetches from the fixed HTTPS asset origin `https://catchybrowsbeautystudio.co.za`, without forwarding the browser's Cookie or Authorization headers. It removes upstream Set-Cookie and CORS headers and adds a no-index response header. A request to the admin hostname root redirects to `/studio/`.

The existing host-only `__Secure-cbbs_session` cookie remains scoped to the admin hostname and `Path=/api`; it is Secure, HttpOnly and SameSite=Strict. No Supabase service-role key or browser-stored access/refresh token is introduced.

## DNS records for the public apex

After setting the repository's GitHub Pages custom domain to `catchybrowsbeautystudio.co.za`, the authoritative DNS provider must publish these apex records:

| Type | Host | Value |
|---|---|---|
| A | `@` | `185.199.108.153` |
| A | `@` | `185.199.109.153` |
| A | `@` | `185.199.110.153` |
| A | `@` | `185.199.111.153` |
| CNAME | `www` | `NtandoSway7929.github.io` |

Only the old apex and `www` website records should be replaced. Do not remove mail, MX, SPF, DKIM, DMARC, mail, SMTP, POP, FTP or other service records as part of the website change. Do not change nameservers until the current HostAfrica DNS zone has been fully inventoried and mail continuity is approved.

The `admin` hostname must not be pointed at GitHub Pages. It is attached as a Worker custom domain after the Cloudflare zone is active. Cloudflare's assigned nameservers must be delegated at the registrar before a pending zone can become active; that nameserver migration remains blocked until existing services and email records have been safely preserved.

## Worker production configuration

The Worker will require:
- `APP_ORIGIN=https://admin.catchybrowsbeautystudio.co.za`
- `ASSET_ORIGIN=https://catchybrowsbeautystudio.co.za`
- The dedicated CBBS Supabase project URL and public anon key.
- A fresh random 32-byte `SESSION_ENCRYPTION_KEY` stored only as a Cloudflare Worker secret.

The custom domain, Worker deployment, session secret, live Supabase migrations/functions and owner provisioning are independent release gates. A green GitHub Actions run validates source code only; it is not evidence these services are live.

## DNS state observed on 31 December 2026

The CBBS Cloudflare zone was still `pending`; Cloudflare assigned `lovisa.ns.cloudflare.com` and `yoxall.ns.cloudflare.com`, while public DNS continued to delegate to HostAfrica (`dan1`–`dan4.host-ww.net`). The public apex and `www` still resolved to `102.218.215.41`. The Cloudflare zone snapshot had only the six HostAfrica baseline A records and no MX/SPF/DMARC/DKIM records. No nameserver, DNS, Worker, GitHub Pages custom-domain or production backend setting was changed during preparation of this plan.

## Release checklist

1. Review and merge the GitHub Pages root-path and Worker proxy code only after all required CI checks pass.
2. Set the GitHub Pages custom domain to the apex in repository Settings → Pages.
3. Preserve/inventory existing authoritative HostAfrica DNS, then replace only the apex and `www` website records with the GitHub Pages values above.
4. Verify apex DNS and GitHub Pages HTTPS certificate before publishing the domain as live.
5. Resolve the HostAfrica-to-Cloudflare nameserver/email/service migration separately; do not cut over prematurely.
6. Once Cloudflare reports the CBBS zone active, attach and deploy the Worker custom domain on `admin.catchybrowsbeautystudio.co.za`.
7. Configure the Worker bindings/secrets, deploy the approved CBBS database migrations and Edge Functions, provision the owner using the controlled AAL2 runbook, and complete deployed browser smoke tests.
8. Verify `/studio/`, sign-in, TOTP, sign-out, every owner workspace, noindex behaviour, same-origin API routing, cookie isolation, and customer/public routes on the correct hostnames.

No production release should be declared complete until all checks above are independently verified.
