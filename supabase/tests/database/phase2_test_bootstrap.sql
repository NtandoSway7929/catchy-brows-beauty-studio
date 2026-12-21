-- Disposable PostgreSQL 17 compatibility layer for the CBBS migration test.
-- This is a test harness, not a replacement for Supabase's managed auth schema.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
create table auth.users (
  id uuid primary key,
  email text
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

-- The production project already has this function and event trigger.
-- A no-op stand-in allows the test to verify that the migration retains the
-- event trigger and revokes direct API-role execution without needing the
-- production function body or privileges.
create or replace function public.rls_auto_enable()
returns event_trigger
language plpgsql
as $$
begin
  return;
end;
$$;

create event trigger ensure_rls
  on ddl_command_end
  execute function public.rls_auto_enable();
