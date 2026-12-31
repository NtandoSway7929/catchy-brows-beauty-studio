# CBBS live Supabase security-advisor and public-repository review

**Review date:** 29 December 2026  
**Supabase project:** `bvqelwkeoqfzdacaoerp` — Catchy Brows Beauty Studio Web  
**Repository:** `NtandoSway7929/catchy-brows-beauty-studio` — public GitHub User-owned repository  
**Scope:** Read-only Supabase security-advisor review, live SQL privilege/function inspection, and GitHub PR #25 added-content scan  
**Status:** **REVIEW COMPLETE — NO LIVE SECURITY CONFIGURATION CHANGED**

This is a point-in-time technical review, not a penetration test, independent security audit, legal opinion, or guarantee that no unknown credential or Personal Information exists in repository history or every prior commit.

## 1. Executive result

The fresh Supabase security check completed. It reported two generic lint categories:

| Advisor finding | Count | Review result |
|---|---:|---|
| Authenticated users can execute `SECURITY DEFINER` functions | 46 | Inspected current live ACLs, function definitions and access helpers. All 46 are denied to `anon`, use `search_path = pg_catalog`, and fall into the intentional, constrained access patterns below. The generic warning remains in Supabase; it is not marked as technically fixed or suppressed. |
| RLS enabled with no policy | 10 | Inspected table privileges. No `anon` or `authenticated` table-level SELECT/INSERT/UPDATE/DELETE privilege exists for any of these ten tables. The no-policy state is intentional default-deny isolation for these internal/controlled data tables. |

**No SQL, grant, policy, function, migration or production resource was changed during this review.**

## 2. Live Supabase findings

### 2.1 Forty-six authenticated-executable SECURITY DEFINER functions

The live database query found 46 functions in the exposed `public` schema with `SECURITY DEFINER` and `EXECUTE` granted to `authenticated`.

The live review confirmed:

- `anon` cannot execute any of these 46 functions.
- Each function has `search_path = pg_catalog`.
- 43 owner RPCs call `app_private.is_owner()`.
- Two customer RPCs use `auth.uid()` and scope rows to the signed-in customer's linked `customers.auth_user_id`.
- One MFA-status RPC requires an authenticated identity and returns owner/AAL status; it does not itself grant privileged access.

The owner helper was inspected live. `app_private.is_owner()` returns true only when both conditions hold:
1. `app_private.is_owner_identity()` identifies the current `auth.uid()` in `public.user_roles` with role `owner`; and
2. the JWT assurance claim is `aal2`.

The customer functions were also inspected:
- `cbbs_customer_list_appointments()` filters the customer profile by `customers.auth_user_id = auth.uid()`, then returns appointments linked to that customer's record.
- `cbbs_customer_request_appointment_reschedule(...)` resolves the customer record through `auth.uid()` and requires the requested appointment to belong to that customer before inserting a reschedule request.

The MFA-status RPC requires `auth.uid()`, calls the owner-identity helper, reads the current JWT `aal`, and returns `access_granted = is_owner AND current_aal = aal2`.

**Classification:** These 46 warnings correspond to the deliberately implemented owner/customer RPC surface rather than a blanket authenticated-user table-access grant. The warning remains visible because Supabase's generic lint rule flags any authenticated-executable SECURITY DEFINER function. Keep the warning documented and re-review if any function grant, helper, function body, search path or identity model changes.

### 2.2 Ten RLS-enabled tables with zero policies

The current advisor listed these ten tables:

| Schema | Tables |
|---|---|
| `app_private` | `cbbs_public_appointment_intake_rate_limits`, `cbbs_public_event_enquiry_rate_limits`, `cbbs_public_event_quote_rate_limits`, `event_quote_acceptance_tokens`, `notification_channel_backlog_decisions`, `notification_channel_release_gates` |
| `public` | `customer_consent_events`, `notification_outbox`, `payment_checkout_attempts`, `payment_provider_events` |

Live privilege checks found, for every one of these ten tables:
- RLS enabled;
- zero policies;
- no direct `anon` SELECT or INSERT;
- no direct `authenticated` SELECT, INSERT, UPDATE or DELETE.

This is a deliberate closed-by-default design. The internal tables are accessed through constrained privileged routines or service-side processing, not by giving browser roles direct table access. The four tables in the `public` schema are not directly exposed merely because their names are in `public`; their API-role table privileges are absent.

**Classification:** Expected deny-by-default state; not an indication that the tables are publicly readable. Do not add permissive policies just to silence the linter. If a direct browser access requirement is introduced, design and test the specific policy first.

## 3. Public GitHub repository scan
The separate [reachable Git-history secret scan](CBBS-GIT-HISTORY-SECRET-SCAN.md) extends this PR-patch review to 635 distinct commits across all ten branch heads enumerated on 29 December 2026. It found no confirmed live credential. Synthetic Brevo and session/password test fixtures are catalogued in that report. The historical scan still excludes unenumerated tags, deleted/unreachable refs and binary objects.


### 3.1 Scope and method

The repository tree at the reviewed PR head contained 337 entries, of which 267 were text-like blobs under 300 KB. No tracked path matched the high-risk filename patterns checked for environment files, private-key files, database exports or dumps, local databases, logs or customer CSV exports.

For PR #25, GitHub returned patches for all 235 changed files. Added lines were scanned for high-confidence credential patterns including:
- Supabase secret keys;
- JWT-shaped service credentials;
- GitHub personal access tokens;
- AWS access-key identifiers;
- private-key PEM headers;
- Stripe live/test secret keys;
- Brevo API-key strings; and
- hard-coded long bearer credentials.

A default-branch code search was also run for common key prefixes/markers, including `sb_secret`, `AKIA`, `ghp_`, `github_pat_`, `sk_live`, `BEGIN PRIVATE KEY`, `service_role` and `xkeysib`. No matching results were returned by that search.

### 3.2 One pattern match reviewed and dismissed as a test fixture

The patch scanner matched a Brevo key-shaped string in:

`supabase/functions/cbbs-notification-dispatch/brevo_test.ts`

Manual inspection confirmed the fixture value is literally:

`xkeysib-test-key-that-is-not-real`

The test uses this synthetic value to assert that the adapter places the configured key into the provider request header. It is not a real API key and is confined to a test fixture. This was a false positive, not a credential exposure.

### 3.3 Email and telephone matches

Added email/phone patterns were reviewed by file category:
- Test recipient addresses use reserved `.invalid` domains or provider-test addresses.
- Provider callback message IDs use `relay.domain.com` test values.
- South African-looking telephone values occur in SQL/TypeScript test fixtures for customer profile, booking and notification tests, not in a customer export.
- The business sender address `bookings@catchybrowsbeautystudio.co.za` appears in the Brevo adapter test as a sender configuration example.

One unnecessary connected-profile email had been included in an earlier draft of the provider review. It was removed from the public repository in the current branch.

### 3.4 Scope limitations

This scan is not GitHub Advanced Security secret scanning, a full history scan, or an external DLP (data-loss-prevention) audit. It covers the current PR's 235 file patches and selected high-risk patterns in the repository's default-branch code search. It does not prove that no credential was ever committed in older repository history, that no secret was exposed and later deleted, or that every possible secret format has been detected.

For a public repository, continue to:
- keep all production secrets in the relevant provider secret manager or CI secret store;
- keep customer Personal Information, enquiry exports, booking records, database dumps, recovery keys and private certificates out of Git, issues, pull requests, logs and screenshots;
- rotate any real credential if later evidence shows it was ever committed; and
- consider a complete historical secret scan with a dedicated secret-scanning tool before production approval.

## 4. Decisions and release impact

| Item | Decision | Required follow-up |
|---|---|---|
| 46 SECURITY DEFINER lint warnings | Accepted as intentional, constrained owner/customer RPC surface after live inspection; warning remains visible | Recheck when grants, owner helper, MFA model or customer-account link logic changes |
| 10 RLS-no-policy warnings | Accepted as intentional no-direct-access tables after live privilege inspection | Preserve deny-by-default behaviour; review any future direct table access request |
| Synthetic Brevo test key | False positive; test fixture only | Keep clearly synthetic and never replace with a real key |
| Customer contact-like test fixtures | Synthetic test data; not a customer export | Keep reserved test addresses and non-real fixture data |
| Public repository | No high-confidence live credential found in this review's checked scope | Maintain prohibition on customer data/secrets in repository; complete history scan before production if available |
| Production deployment | Not authorised by this review | Existing legal, provider-contract, privacy and production activation gates still apply |

## 5. Verification record

- Supabase security issue status: `complete`.
- Authenticated-executable SECURITY DEFINER count: 46.
- Those functions denied to `anon`: 46.
- Owner AAL2-gated RPCs: 43.
- Customer identity-scoped RPCs: 2.
- Owner MFA status RPC: 1.
- RLS-enabled/no-policy tables: 10.
- Direct API-role table grants on those ten: none for `anon` or `authenticated`.
- PR #25 changed files examined: 235; patches returned for all 235.
- High-confidence credential-pattern matches manually retained as genuine secrets: 0.
- Production changes made: 0.

**Conclusion:** The current Supabase lint warnings have an understood and verified access-control explanation. The PR patch scan found no genuine live credential in its checked scope. This review does not replace a complete repository-history secret scan, production penetration test or independent security assessment.
