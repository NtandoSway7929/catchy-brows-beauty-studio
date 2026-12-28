# CBBS owner multi-factor authentication

## Enforcement model

CBBS owner administration requires Supabase Auth **AAL2** (Authenticator Assurance Level 2). A normal password or email sign-in produces AAL1; a verified second factor, such as an authenticator-app TOTP code, upgrades the signed access token to AAL2.

The forward-only migration:

- Separates the trusted database owner-role check into an internal app_private.is_owner_identity() predicate that browser/API roles cannot execute.
- Redefines app_private.is_owner() to require both the database owner role and the signed JWT claim aal = aal2.
- Uses that single predicate for existing owner RLS policies and owner RPC checks, so the requirement applies to owner reads and writes rather than relying on a hidden UI route.
- Adds one limited authenticated self-status RPC, cbbs_owner_mfa_status(). It reports only whether the caller's own account has the owner role, the caller's current AAL, the required AAL and whether owner access is granted. It returns no business, customer, appointment, event, payment, notification or other-user data.
- Treats JWTs without an AAL claim as AAL1.

All routes beneath `/studio` now pass through a shared client route gate, except `/studio/security`. The gate calls the database self-status RPC before protected page content mounts. It blocks missing sessions, non-owner accounts and sessions below AAL2, and directs users to the single MFA sign-in path. This improves the sign-in journey; database RLS and owner RPC checks remain the actual authorization boundary.

Customer self-service operations are not changed by this owner-specific rule.

## Owner provisioning and sign-in

The role assignment remains out-of-band. There is no public self-service owner-promotion path.

1. An authorised administrator creates the intended identity in Supabase Auth and independently verifies the identity and email with the business owner.
2. Before assigning the owner role, the intended user visits /studio/security and signs in with their Auth credentials. The self-status RPC allows this authenticated account to check its own assurance level and whether its own owner role is present. It does not expose any studio data.
3. If no verified TOTP factor exists, choose **Set up authenticator app**, scan the displayed QR code with an authenticator app, and enter the current six-digit code to verify it.
4. On later sign-ins, enter a code from one of the verified authenticator factors. The page challenges and verifies the selected factor, then checks the returned session using the database MFA status RPC.
5. The administrator retrieves the exact Auth user UUID from the trusted Auth administration interface and uses the reviewed one-time owner bootstrap process to assign the owner role.
6. Once the role exists and the session is AAL2, the database owner predicate allows access to existing owner workspaces. AAL2 without the owner role is not sufficient; the owner role without AAL2 is not sufficient.

The enrolment QR code and secret exist only in component memory during setup. They are not written to local storage, logs, application tables or the notification queue. Save the authenticator in a secure place before closing the setup page. If the owner loses every factor, recovery requires a separately authenticated administrator process; do not weaken the database AAL2 predicate to restore access.

## Verification

phase2_owner_mfa_enforcement_tests.sql exercises AAL1 denial, missing-AAL fail-closed behaviour, AAL2 owner access, non-owner self-status isolation, anonymous denial and the function privilege boundary. PostgreSQL CI provides a narrow auth.jwt() test stub; it does not replace Supabase Auth or establish managed-project MFA configuration.

## Release boundary

This change remains in draft PR #25. The migration is not applied to the managed CBBS Supabase project; no Auth MFA setting, owner account, factor, recovery method, secret, production deployment or customer message is created or changed by this source implementation. Before production release, enable/verify Supabase Auth TOTP, provision the real Auth identity, complete TOTP setup, use a separately approved administrative procedure to assign the owner role, apply the migration under a separately approved release, and verify JWT assurance and database denial behaviour against the managed project.
