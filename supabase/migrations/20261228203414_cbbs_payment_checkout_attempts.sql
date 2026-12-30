-- CBBS: durable checkout-attempt traceability.
-- Each hosted PayFast/Yoco checkout attempt is tied to the exact amount due.
-- This records attempt metadata only; provider adapters remain responsible for
-- creating hosted sessions and independently verifying provider status.

begin;

create table public.payment_checkout_attempts (
  id uuid primary key default gen_random_uuid(),
  payment_obligation_id uuid not null
    references public.payment_obligations(id) on delete restrict,
  payment_transaction_id uuid
    references public.payment_transactions(id) on delete restrict,
  provider_name text not null check (provider_name in ('payfast', 'yoco')),
  attempt_reference text not null unique
    check (length(attempt_reference) between 1 and 200),
  provider_session_reference text
    check (provider_session_reference is null or length(provider_session_reference) between 1 and 200),
  amount numeric(12,2) not null check (amount > 0),
  currency char(3) not null default 'ZAR' check (currency = 'ZAR'),
  status text not null default 'created'
    check (status in (
      'created', 'checkout_open', 'awaiting_provider',
      'verification_required', 'succeeded', 'failed', 'expired', 'cancelled'
    )),
  initiated_at timestamptz not null default now(),
  expires_at timestamptz,
  last_status_checked_at timestamptz,
  verification_required_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_checkout_attempt_terminal_state check (
    (status in ('succeeded','failed','expired','cancelled') and resolved_at is not null)
    or (status not in ('succeeded','failed','expired','cancelled') and resolved_at is null)
  ),
  constraint payment_checkout_attempt_verification_time check (
    (status = 'verification_required' and verification_required_at is not null)
    or (status <> 'verification_required' and verification_required_at is null)
  ),
  constraint payment_checkout_attempt_transaction_unique unique (payment_transaction_id),
  constraint payment_checkout_attempt_provider_session_unique
    unique (provider_name, provider_session_reference)
);

create index payment_checkout_attempts_obligation_status_idx
  on public.payment_checkout_attempts(payment_obligation_id, status, initiated_at desc);
create index payment_checkout_attempts_deadline_review_idx
  on public.payment_checkout_attempts(initiated_at, status)
  where status in ('created','checkout_open','awaiting_provider','verification_required');

alter table public.payment_checkout_attempts enable row level security;
revoke all on public.payment_checkout_attempts from public, anon, authenticated;
grant select, insert, update on public.payment_checkout_attempts to service_role;

create trigger trg_payment_checkout_attempts_updated_at
  before update on public.payment_checkout_attempts
  for each row execute function app_private.set_updated_at();

comment on table public.payment_checkout_attempts is
  'Server-side trace of individual hosted PayFast/Yoco checkout attempts, linked to a specific payment obligation. No card or raw provider payload data is stored.';
comment on column public.payment_checkout_attempts.attempt_reference is
  'CBBS-generated unique reference included in hosted checkout metadata for reconciliation.';
comment on column public.payment_checkout_attempts.status is
  'verification_required means the provider result is unresolved; deadline processing must hold the linked booking for owner review rather than infer payment success or cancel prematurely.';

commit;
