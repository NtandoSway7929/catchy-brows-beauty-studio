# CBBS — Owner Bootstrap and Database Security Review

**Status:** Runbook and source review only. No hosted database changes have been made.
**Project:** `bvqelwkeoqfzdacaoerp` (CBBS dedicated Supabase project, eu-west-1).
**Branch:** `feat/phase-2-database-foundation`

## 1. Hosted-project baseline (read-only inspection)

On 21 December 2026, the connected CBBS Supabase project was reachable and reported PostgreSQL 17.12. The following read-only checks returned:

- Public schema tables: **0**
- Recorded applied migrations: **0**
- Security Advisor: one warning for `public.rls_auto_enable()`, a `SECURITY DEFINER` function executable by `anon` and `authenticated`.

The warning is present on the hosted project before the proposed CBBS foundation is installed. The foundation migration includes an explicit `REVOKE` for `PUBLIC`, `anon` and `authenticated` on this function. That proposed change has not been applied or verified against the managed project's event-trigger behavior.

Advisor remediation reference: https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable

## 2. Source-level security review

### Controls present in the migration source

- RLS is enabled on all 24 application tables.
- Operational tables use owner-only policies; `app_private.is_owner()` requires both the database-controlled `user_roles` owner role and a verified Supabase Auth JWT assurance claim of `aal2`.
- The `user_roles` table has a read-only owner policy and no authenticated insert/update/delete policy. An authenticated user therefore cannot grant themselves the owner role through the Data API. A regression test attempts owner self-elevation as a non-owner and asserts that it is rejected. The test harness grants the simulated API roles `USAGE` on the `auth` schema and `EXECUTE` on the `auth.uid()` stub only; it does not grant access to `auth.users`.
- Public catalogue policies expose only published categories, active services under published categories, active add-ons and currently valid prices.
- Privileged booking RPCs check `app_private.is_owner()`, use a fixed `search_path`, and explicitly revoke execution from `PUBLIC` and `anon` before granting execution to `authenticated`.
- The deadline worker explicitly revokes execution from `PUBLIC`, `anon` and `authenticated`, then grants it to `service_role`.
- The central owner predicate is in the non-public `app_private` schema. It is executable by authenticated users only so PostgreSQL can evaluate owner RLS policies, and it returns true only for the assigned owner role plus JWT `aal2`. Its role-only helper, `app_private.is_owner_identity()`, is internal and not executable by API roles.
- Audit events are protected against update and delete by a trigger.

### Important release checks still required

1. Confirm the real managed `ensure_rls` event trigger and its function owner/privileges after the `rls_auto_enable()` revoke. The disposable CI harness uses a no-op stand-in and cannot establish this.
2. Run the Security Advisor after applying migrations in an approved disposable Supabase environment. Confirm no unexpected `SECURITY DEFINER` function is exposed to `anon` or `authenticated`.
3. Review effective table, sequence, schema and function privileges in managed Supabase. RLS is row-level filtering; grants determine whether a role can reach an object at all.
4. Verify that no views, RPCs, Storage policies or future tables are introduced without their own explicit security review.
5. Keep service-role and database-owner credentials exclusively on trusted server-side/admin paths. Never expose them in browser code or `NEXT_PUBLIC_*` variables.
6. Enrol and enforce MFA for the owner account before enabling administrative access. The shared `/studio` route gate directs every workspace through `/studio/security`, but do not rely on this client-side route gate as an authorization boundary; database RLS and owner RPC checks must continue to require AAL2.

## 3. Controlled first-owner bootstrap

The first owner must be provisioned out-of-band by an authorized database administrator after the owner has created and verified their Supabase Auth identity. There is intentionally no public RPC or self-service policy that can assign the owner role.

### Preconditions

- Confirm the correct CBBS Supabase project reference before opening the SQL editor.
- Create the intended owner identity through the Supabase Auth administration interface.
- Independently verify the identity and email with the business owner.
- Before assigning the owner role, have the intended user sign in at /studio/security and complete Supabase Auth TOTP enrolment and verification. The self-status endpoint can be used by any authenticated account but reveals only that caller's own owner-role boolean and AAL status; it exposes no studio data.
- Confirm that the intended Auth session reports AAL2 after TOTP verification. Securely store the authenticator and administrator-controlled recovery method.
- Retrieve the exact Auth user UUID from the trusted Auth administration interface. Do not identify the user by an unverified email supplied in a request.
- Ensure the foundation migration has been applied and `public.user_roles` exists in the intended non-production environment.
- Execute this once using a trusted database-administrator session (for example, the Supabase SQL editor with the appropriate administrative role). Never run it from the website or a customer-facing API.

### One-time SQL template

Replace the placeholder with the exact, independently verified Auth user UUID. The block deliberately refuses to run if any owner already exists or if the Auth identity is missing.

```sql
begin;

do $owner_bootstrap$
declare
  v_owner_user_id uuid := '<VERIFIED_AUTH_USER_UUID>'::uuid;
begin
  if not exists (
    select 1 from auth.users where id = v_owner_user_id
  ) then
    raise exception 'Bootstrap stopped: the verified Auth user does not exist';
  end if;

  if exists (
    select 1 from public.user_roles where role = 'owner'
  ) then
    raise exception 'Bootstrap stopped: an owner role already exists; use the separately reviewed owner-change procedure';
  end if;

  insert into public.user_roles (user_id, role, created_by)
  values (v_owner_user_id, 'owner', null);
end;
$owner_bootstrap$;

commit;
```

Do not replace the placeholder with an email address. Do not add an `ON CONFLICT DO UPDATE` clause: it could silently elevate an existing account.

### Post-bootstrap verification

Run using the trusted administrative session:

```sql
select
  ur.user_id,
  u.email,
  ur.role,
  ur.created_at,
  ur.created_by
from public.user_roles ur
join auth.users u on u.id = ur.user_id
where ur.role = 'owner';
```

Then sign in as the intended owner and verify:

- the authenticated session belongs to the expected Auth user;
- MFA is enrolled and the administrative access policy requires the intended assurance level;
- the owner-only dashboard/server endpoints reject anon and non-owner sessions;
- a second, non-owner test account cannot read operational data or invoke owner RPCs.

Do not create a second owner merely to test access. Use a separate non-owner Auth account.

## 4. Adding or removing owners later

Do not reuse the first-owner bootstrap block. Owner changes require a separately reviewed, audited administrative procedure with explicit business authorization, identity verification, MFA confirmation, and a recovery plan. The current schema does not provide a self-service owner-management workflow.

## 5. Disposable PostgreSQL CI verification

The latest GitHub Actions run, [run #82](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/50715323392), completed successfully on 21 December 2026 using disposable PostgreSQL 17.

All workflow steps passed, including migration application, foundation assertions, schema and function privilege-boundary checks, public/owner RLS access, the non-owner self-elevation rejection test, payment allocation integrity, seven-day deadline cancellation, owner confirmation/training capacity, owner decline, owner completion and post-test container cleanup.

The privilege-boundary suite verifies that anonymous users cannot access the private application schema, execute owner RPCs, write to application tables or create objects in the public schema. It also verifies that neither API role can directly use, read or update application identity sequences; API roles cannot execute internal trigger/helper functions; authenticated users retain the intended owner predicate and owner RPC execution; and the payment-deadline worker is executable by `service_role` but not by `anon` or `authenticated`.

A catalog-level regression assertion now requires every `SECURITY DEFINER` function in `public` and `app_private` to pin its `search_path` to `pg_catalog`. This assertion passed in run #82.

The CI auth schema is a deliberately limited stub. Its grants permit the simulated API roles to call `auth.uid()`; they do not grant access to `auth.users`. The event trigger remains a no-op stand-in. This result validates the migration/test behavior in the disposable harness only and does not establish managed Supabase event-trigger compatibility or effective hosted-project privileges.

Earlier full-suite results: [run #76](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/50714766866), [run #70](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/50714607402) and [run #61](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/50713896702).

## 6. Verification boundary

This review inspected migration source, the GitHub Actions test harness, the live project's metadata, public table inventory, migration inventory and Security Advisor. It did not apply migrations, change grants, create Auth users, assign owner roles, alter event triggers, or modify the hosted database.

The SQL bootstrap template is documentation only and has not been executed. Disposable PostgreSQL CI is not equivalent to managed Supabase validation.
