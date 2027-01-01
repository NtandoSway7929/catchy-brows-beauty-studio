# CBBS owner access

## Enforcement model

CBBS owner administration uses **password-authenticated sign-in (AAL1) plus the existing database owner role**. A time-based authenticator app (TOTP) is not required to use the studio portal. A session may still be AAL2 if the account has an authenticator enrolled, but the additional factor is not part of the CBBS owner-access decision.

The forward-only password-only migration:

- Keeps `app_private.is_owner_identity()` as the internal role check against `public.user_roles`.
- Redefines `app_private.is_owner()` to require the existing owner role but not an AAL2 claim.
- Uses that single predicate for existing owner RLS policies and owner RPC checks, so the owner role remains the authorization boundary.
- Updates `public.cbbs_owner_mfa_status()` to report `required_aal = aal1` and grant access only when the caller has the owner role.
- Treats JWTs without an AAL claim as AAL1.
- Keeps owner self-service role assignment disabled. No user can promote their own account to owner.

The session broker still requires a valid authenticated session and checks the owner status server-side before it forwards owner actions. The owner role is also evaluated in the database through RLS and owner RPCs. Hiding controls in the interface is not the security boundary.

Customer self-service operations are not changed by this owner-specific rule.

## Owner sign-in

1. Open `/studio/security` on the CBBS admin portal.
2. Sign in with the assigned CBBS owner email address and password.
3. Open the studio workspace. No QR scan, authenticator code or authenticator-app enrolment is required.

Existing TOTP factors registered with Supabase Auth are not consulted by the CBBS owner-role predicate. This source change does not directly delete enrolled factors from Supabase Auth.

## Security impact

Removing the second factor makes a compromised owner password sufficient to start an authenticated owner session. Keep the owner password unique and strong, do not share the owner account, and use the sign-out control on shared devices. Existing safeguards remain in place: the secure session cookie, origin checks, rate limits, server-side owner-role checks, RPC allowlists, JWT validation and database RLS.

## Verification

`phase2_owner_mfa_enforcement_tests.sql` now verifies:

- An AAL1 password-authenticated owner can use owner-scoped database access.
- A JWT without an AAL claim is treated as AAL1 and remains valid for an assigned owner.
- AAL2 sessions continue to work but are not required.
- A non-owner is denied even with AAL2.
- Anonymous clients cannot invoke the owner self-status RPC.

## Deployment status

The owner predicate and self-status RPC change has been applied to the managed CBBS Supabase project and verified with a synthetic authenticated AAL1 claim for the existing owner account. The matching application changes are in PR #42 and require the required CI checks and Cloudflare Worker deployment before the live admin portal stops asking for the authenticator.
