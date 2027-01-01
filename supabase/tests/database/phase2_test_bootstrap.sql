-- Disposable PostgreSQL 17 compatibility layer for the CBBS migration test.
-- This is a test harness, not a replacement for Supabase's managed auth schema.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
create table auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

-- Match the relevant Supabase API-role access to auth.uid(). This grants
-- schema visibility and function execution only, not access to auth.users.
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

-- Limited JWT claim compatibility for PostgreSQL CI. Existing owner workflow
-- tests default to AAL2; the MFA-specific suite explicitly supplies AAL1.
create or replace function auth.jwt()
returns jsonb
language sql
stable
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'sub', nullif(current_setting('request.jwt.claim.sub', true), ''),
    'aal', case
      when current_setting('request.jwt.claim.aal', true) = '__missing__' then null
      else coalesce(
        nullif(current_setting('request.jwt.claim.aal', true), ''),
        'aal2'
      )
    end
  ));
$$;
grant execute on function auth.jwt() to anon, authenticated, service_role;

-- Model Supabase's documented ensure_rls event-trigger behavior rather than
-- using a no-op. This lets CI prove that revoking direct API EXECUTE does not
-- disable the existing SECURITY DEFINER event trigger.
create or replace function public.rls_auto_enable()
returns event_trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  cmd record;
begin
  for cmd in
    select *
    from pg_event_trigger_ddl_commands()
    where command_tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      and object_type in ('table', 'partitioned table')
  loop
    if cmd.schema_name is not null
       and cmd.schema_name = 'public'
       and cmd.schema_name not in ('pg_catalog', 'information_schema')
       and cmd.schema_name not like 'pg_toast%'
       and cmd.schema_name not like 'pg_temp%' then
      begin
        execute format('alter table if exists %s enable row level security', cmd.object_identity);
      exception
        when others then
          raise log 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      end;
    end if;
  end loop;
end;
$$;

create event trigger ensure_rls
  on ddl_command_end
  when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
  execute function public.rls_auto_enable();


-- Supabase auth.role() compatibility for service-role-only RPC assertions.
create or replace function auth.role()
returns text
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    current_user
  );
$$;
grant execute on function auth.role() to anon, authenticated, service_role;
