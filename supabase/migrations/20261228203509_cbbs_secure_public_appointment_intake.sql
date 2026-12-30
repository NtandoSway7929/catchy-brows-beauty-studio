-- Public appointment submissions must pass through the verified Edge Function.
-- The browser must never be able to invoke the SECURITY DEFINER intake RPC directly.
begin;

create table app_private.cbbs_public_appointment_intake_rate_limits (
  request_fingerprint text primary key
    check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null,
  attempt_count integer not null check (attempt_count >= 1),
  updated_at timestamptz not null default clock_timestamp()
);

alter table app_private.cbbs_public_appointment_intake_rate_limits
  enable row level security;

create index cbbs_public_intake_rate_limits_updated_at_idx
  on app_private.cbbs_public_appointment_intake_rate_limits(updated_at);

revoke all on table app_private.cbbs_public_appointment_intake_rate_limits
  from public, anon, authenticated, service_role;

create or replace function public.cbbs_allow_public_appointment_intake(
  p_request_fingerprint text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_attempt_count integer;
begin
  if p_request_fingerprint is null
     or p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'A valid request fingerprint is required';
  end if;

  -- Keep only recent pseudonymous fingerprints. The raw network address is
  -- never written to the database.
  delete from app_private.cbbs_public_appointment_intake_rate_limits
  where updated_at < clock_timestamp() - interval '24 hours';

  -- Ten submissions per network address per rolling one-hour window.
  -- The upsert is atomic, including when two requests arrive simultaneously.
  insert into app_private.cbbs_public_appointment_intake_rate_limits as current_limit (
    request_fingerprint, window_started_at, attempt_count, updated_at
  )
  values (
    p_request_fingerprint, clock_timestamp(), 1, clock_timestamp()
  )
  on conflict (request_fingerprint) do update
    set window_started_at = case
          when clock_timestamp() >= current_limit.window_started_at + interval '1 hour'
            then clock_timestamp()
          else current_limit.window_started_at
        end,
        attempt_count = case
          when clock_timestamp() >= current_limit.window_started_at + interval '1 hour'
            then 1
          else current_limit.attempt_count + 1
        end,
        updated_at = clock_timestamp()
  returning attempt_count into v_attempt_count;

  return v_attempt_count <= 10;
end;
$$;

-- Only the trusted Edge Function's service-role client may consume the
-- rate-limit gate or execute the appointment-creation function.
revoke all on function public.cbbs_allow_public_appointment_intake(text)
  from public, anon, authenticated;
grant execute on function public.cbbs_allow_public_appointment_intake(text)
  to service_role;

revoke all on function public.cbbs_submit_appointment_request(
  text, text, timestamp with time zone, text, text, text, jsonb, uuid
) from public, anon, authenticated;
grant execute on function public.cbbs_submit_appointment_request(
  text, text, timestamp with time zone, text, text, text, jsonb, uuid
) to service_role;

comment on table app_private.cbbs_public_appointment_intake_rate_limits is
  'Stores short-lived HMAC fingerprints for public appointment-intake throttling; never stores raw IP addresses.';
comment on function public.cbbs_allow_public_appointment_intake(text) is
  'Service-role-only atomic limit: ten appointment-intake attempts per HMAC fingerprint per rolling hour.';

commit;
