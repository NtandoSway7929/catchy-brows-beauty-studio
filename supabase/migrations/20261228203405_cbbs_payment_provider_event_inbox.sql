-- Durable, privacy-minimised inbox for PayFast and Yoco server notifications.
-- This stores event identity and verification metadata, not raw provider payloads.
-- Provider adapters must authenticate and independently verify transactions before
-- setting verification_status='verified' or verified_provider_completed_at.

create table public.payment_provider_events (
  id uuid primary key default gen_random_uuid(),
  provider_name text not null check (provider_name in ('payfast', 'yoco')),
  provider_event_key text not null check (
    length(provider_event_key) between 1 and 200
  ),
  provider_transaction_reference text not null check (
    length(provider_transaction_reference) between 1 and 200
  ),
  event_type text not null check (length(event_type) between 1 and 100),
  payload_sha256 text not null check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  received_at timestamptz not null default now(),
  verification_status text not null default 'pending'
    check (verification_status in ('pending', 'verified', 'rejected')),
  signature_verified_at timestamptz,
  provider_confirmed_at timestamptz,
  verified_provider_completed_at timestamptz,
  payment_transaction_id uuid references public.payment_transactions(id) on delete restrict,
  processing_status text not null default 'pending'
    check (processing_status in ('pending', 'processing', 'processed', 'retry', 'rejected', 'ignored')),
  processing_attempts integer not null default 0 check (processing_attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  processed_at timestamptz,
  last_error_code text check (last_error_code is null or length(last_error_code) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_provider_event_idempotency
    unique (provider_name, provider_event_key),
  constraint payment_provider_event_verification_consistency check (
    (verification_status = 'verified' and signature_verified_at is not null)
    or
    (verification_status <> 'verified'
      and signature_verified_at is null
      and verified_provider_completed_at is null)
  ),
  constraint payment_provider_event_completion_requires_verification check (
    verified_provider_completed_at is null
    or (verification_status = 'verified' and provider_confirmed_at is not null)
  ),
  constraint payment_provider_event_processed_consistency check (
    (processing_status = 'processed' and processed_at is not null)
    or
    (processing_status <> 'processed' and processed_at is null)
  )
);

create index payment_provider_events_work_idx
  on public.payment_provider_events(processing_status, next_attempt_at, received_at)
  where processing_status in ('pending', 'retry');

create index payment_provider_events_transaction_idx
  on public.payment_provider_events(payment_transaction_id)
  where payment_transaction_id is not null;

-- Provider event records are an internal server-side integration boundary.
-- Do not expose event metadata or write access to browser/API roles.
alter table public.payment_provider_events enable row level security;
revoke all on public.payment_provider_events from public, anon, authenticated;
grant select, insert, update on public.payment_provider_events to service_role;

create trigger trg_payment_provider_events_updated_at
  before update on public.payment_provider_events
  for each row execute function app_private.set_updated_at();

comment on table public.payment_provider_events is
  'Minimised server-side inbox for authenticated PayFast/Yoco notifications; raw payloads are deliberately not retained.';
comment on column public.payment_provider_events.provider_event_key is
  'Stable provider event identifier, or provider-adapter-generated deterministic fingerprint where the provider has no event ID.';
comment on column public.payment_provider_events.payload_sha256 is
  'SHA-256 digest of the exact received payload for correlation/integrity checks; never the raw payload.';
comment on column public.payment_provider_events.verified_provider_completed_at is
  'Provider completion timestamp only after signature authentication and independent provider transaction verification.';
