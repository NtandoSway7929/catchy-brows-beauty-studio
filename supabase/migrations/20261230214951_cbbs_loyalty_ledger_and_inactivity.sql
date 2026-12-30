-- CBBS: loyalty transaction ledger, 12-month reward expiry, and 6-month customer inactivity tracking.
-- Implements loyalty as an immutable transaction ledger (not a manually edited balance).
-- Inactive customers are marked 'inactive' after 6 months of no activity and are never destroyed.

begin;

create table public.loyalty_accounts (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null unique
    references public.customers(id) on delete restrict,
  status text not null default 'active'
    check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index loyalty_accounts_status_idx
  on public.loyalty_accounts(status);

alter table public.loyalty_accounts enable row level security;
revoke all on public.loyalty_accounts from public, anon, authenticated;
grant select, insert, update on public.loyalty_accounts to service_role;

create trigger trg_loyalty_accounts_updated_at
  before update on public.loyalty_accounts
  for each row execute function app_private.set_updated_at();

create table public.loyalty_transactions (
  id uuid primary key default gen_random_uuid(),
  loyalty_account_id uuid not null
    references public.loyalty_accounts(id) on delete restrict,
  customer_id uuid not null
    references public.customers(id) on delete restrict,
  transaction_type text not null
    check (transaction_type in ('earn', 'redeem', 'expire', 'adjust')),
  points integer not null check (points <> 0),
  source_type text not null default 'manual'
    check (source_type in ('appointment', 'training', 'event', 'referral', 'manual', 'expiry_job')),
  source_id uuid,
  expires_at timestamptz,
  expired_by_transaction_id uuid
    references public.loyalty_transactions(id) on delete restrict,
  reference_note text
    check (reference_note is null or length(reference_note) <= 500),
  idempotency_key text unique
    check (idempotency_key is null or length(idempotency_key) between 1 and 200),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint loyalty_tx_sign_consistency check (
    (transaction_type = 'earn' and points > 0 and expires_at is not null)
    or (transaction_type = 'redeem' and points < 0 and expires_at is null)
    or (transaction_type = 'expire' and points < 0 and expires_at is null)
    or (transaction_type = 'adjust' and points <> 0)
  )
);

create index loyalty_transactions_account_created_idx
  on public.loyalty_transactions(loyalty_account_id, created_at desc);

create index loyalty_transactions_customer_created_idx
  on public.loyalty_transactions(customer_id, created_at desc);

create index loyalty_transactions_expiry_due_idx
  on public.loyalty_transactions(expires_at)
  where transaction_type = 'earn' and expired_by_transaction_id is null;

alter table public.loyalty_transactions enable row level security;
revoke all on public.loyalty_transactions from public, anon, authenticated;
grant select, insert, update on public.loyalty_transactions to service_role;

-- Enforce immutability of loyalty ledger rows (only expired_by_transaction_id may be stamped once).
create or replace function app_private.cbbs_guard_loyalty_tx_immutability()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '42501', message = 'Loyalty ledger entries cannot be deleted';
  end if;

  if new.id is distinct from old.id
     or new.loyalty_account_id is distinct from old.loyalty_account_id
     or new.customer_id is distinct from old.customer_id
     or new.transaction_type is distinct from old.transaction_type
     or new.points is distinct from old.points
     or new.source_type is distinct from old.source_type
     or new.source_id is distinct from old.source_id
     or new.expires_at is distinct from old.expires_at
     or new.reference_note is distinct from old.reference_note
     or new.idempotency_key is distinct from old.idempotency_key
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception using errcode = '42501', message = 'Loyalty ledger entries are immutable';
  end if;

  if old.expired_by_transaction_id is not null
     and new.expired_by_transaction_id is distinct from old.expired_by_transaction_id then
    raise exception using errcode = '42501', message = 'Loyalty expiry link cannot be modified once set';
  end if;

  return new;
end;
$$;

create trigger trg_loyalty_transactions_immutable
  before update or delete on public.loyalty_transactions
  for each row execute function app_private.cbbs_guard_loyalty_tx_immutability();

-- Scheduled service-role RPC: mark customers inactive after 6 months with no recorded activity.
-- Customer records are preserved (never deleted).
create or replace function public.cbbs_mark_inactive_customers()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_cutoff timestamptz := clock_timestamp() - interval '6 months';
  v_marked_count integer := 0;
begin
  with last_activity as (
    select
      c.id as customer_id,
      greatest(
        c.created_at,
        coalesce((select max(a.created_at) from public.appointments a where a.customer_id = c.id), c.created_at),
        coalesce((select max(t.created_at) from public.training_enrolments t where t.customer_id = c.id), c.created_at),
        coalesce((select max(e.created_at) from public.event_enquiries e where e.customer_id = c.id), c.created_at),
        coalesce((select max(b.created_at) from public.event_bookings b where b.customer_id = c.id), c.created_at),
        coalesce((select max(l.created_at) from public.loyalty_transactions l where l.customer_id = c.id), c.created_at)
      ) as last_active_at
    from public.customers c
    where c.status = 'active'
  ),
  updated as (
    update public.customers c
    set status = 'inactive'
    from last_activity la
    where c.id = la.customer_id
      and la.last_active_at < v_cutoff
    returning c.id
  )
  select count(*) into v_marked_count from updated;

  if v_marked_count > 0 then
    insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
    values (
      null,
      'customer.inactivity_sweep',
      'customer',
      null,
      jsonb_build_object('marked_inactive_count', v_marked_count, 'cutoff_at', v_cutoff)
    );
  end if;

  return v_marked_count;
end;
$$;

revoke all on function public.cbbs_mark_inactive_customers() from public, anon, authenticated;
grant execute on function public.cbbs_mark_inactive_customers() to service_role;

-- Scheduled service-role RPC: expire loyalty earn transactions older than 12 months.
-- Posts an offsetting 'expire' transaction capped at the account's current positive balance.
create or replace function public.cbbs_expire_loyalty_rewards()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_row record;
  v_balance integer;
  v_expire_points integer;
  v_expire_tx_id uuid;
  v_expired_count integer := 0;
begin
  for v_row in
    select lt.id, lt.loyalty_account_id, lt.customer_id, lt.points
    from public.loyalty_transactions lt
    where lt.transaction_type = 'earn'
      and lt.expires_at <= v_now
      and lt.expired_by_transaction_id is null
    order by lt.expires_at, lt.id
    for update skip locked
  loop
    perform pg_advisory_xact_lock(hashtext('cbbs-loyalty-account:' || v_row.loyalty_account_id::text));

    select coalesce(sum(points), 0)::integer
    into v_balance
    from public.loyalty_transactions
    where loyalty_account_id = v_row.loyalty_account_id;

    v_expire_points := least(v_row.points, greatest(v_balance, 0));

    if v_expire_points > 0 then
      insert into public.loyalty_transactions(
        loyalty_account_id, customer_id, transaction_type, points,
        source_type, source_id, reference_note, idempotency_key
      ) values (
        v_row.loyalty_account_id,
        v_row.customer_id,
        'expire',
        -v_expire_points,
        'expiry_job',
        v_row.id,
        'Automatic 12-month loyalty reward expiry',
        'loyalty-expire:' || v_row.id::text
      )
      returning id into v_expire_tx_id;

      update public.loyalty_transactions
      set expired_by_transaction_id = v_expire_tx_id
      where id = v_row.id;

      insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
      values (
        null,
        'loyalty.reward_expired',
        'loyalty_transaction',
        v_expire_tx_id,
        jsonb_build_object(
          'customer_id', v_row.customer_id,
          'source_transaction_id', v_row.id,
          'expired_points', v_expire_points
        )
      );

      v_expired_count := v_expired_count + 1;
    else
      -- Already redeemed before expiry; mark self-referenced to close out expiry check.
      update public.loyalty_transactions
      set expired_by_transaction_id = v_row.id
      where id = v_row.id;
    end if;
  end loop;

  return v_expired_count;
end;
$$;

revoke all on function public.cbbs_expire_loyalty_rewards() from public, anon, authenticated;
grant execute on function public.cbbs_expire_loyalty_rewards() to service_role;

-- Owner AAL2 RPC: list loyalty accounts with ledger-derived balances.
create or replace function public.cbbs_owner_list_loyalty_accounts(p_limit integer default 50)
returns table (
  loyalty_account_id uuid,
  customer_id uuid,
  customer_name text,
  customer_email text,
  customer_phone text,
  customer_status text,
  account_status text,
  current_balance integer,
  lifetime_earned integer,
  lifetime_redeemed integer,
  lifetime_expired integer,
  expiring_within_30_days integer,
  last_transaction_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  return query
  select
    la.id as loyalty_account_id,
    c.id as customer_id,
    c.full_name as customer_name,
    c.email as customer_email,
    c.phone as customer_phone,
    c.status as customer_status,
    la.status as account_status,
    coalesce(sum(lt.points), 0)::integer as current_balance,
    coalesce(sum(case when lt.transaction_type = 'earn' then lt.points else 0 end), 0)::integer as lifetime_earned,
    coalesce(abs(sum(case when lt.transaction_type = 'redeem' then lt.points else 0 end)), 0)::integer as lifetime_redeemed,
    coalesce(abs(sum(case when lt.transaction_type = 'expire' then lt.points else 0 end)), 0)::integer as lifetime_expired,
    coalesce(sum(
      case
        when lt.transaction_type = 'earn'
         and lt.expired_by_transaction_id is null
         and lt.expires_at <= clock_timestamp() + interval '30 days'
        then lt.points else 0
      end
    ), 0)::integer as expiring_within_30_days,
    max(lt.created_at) as last_transaction_at
  from public.loyalty_accounts la
  join public.customers c on c.id = la.customer_id
  left join public.loyalty_transactions lt on lt.loyalty_account_id = la.id
  group by la.id, c.id
  order by max(lt.created_at) desc nulls last, la.created_at desc
  limit v_limit;
end;
$$;

revoke all on function public.cbbs_owner_list_loyalty_accounts(integer) from public, anon, authenticated;
grant execute on function public.cbbs_owner_list_loyalty_accounts(integer) to authenticated;

-- Owner AAL2 RPC: view loyalty ledger for a specific customer.
create or replace function public.cbbs_owner_customer_loyalty_ledger(
  p_customer_id uuid,
  p_limit integer default 50
)
returns table (
  id uuid,
  transaction_type text,
  points integer,
  source_type text,
  source_id uuid,
  expires_at timestamptz,
  expired_by_transaction_id uuid,
  reference_note text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  return query
  select
    lt.id,
    lt.transaction_type,
    lt.points,
    lt.source_type,
    lt.source_id,
    lt.expires_at,
    lt.expired_by_transaction_id,
    lt.reference_note,
    lt.created_at
  from public.loyalty_transactions lt
  where lt.customer_id = p_customer_id
  order by lt.created_at desc, lt.id desc
  limit v_limit;
end;
$$;

revoke all on function public.cbbs_owner_customer_loyalty_ledger(uuid, integer) from public, anon, authenticated;
grant execute on function public.cbbs_owner_customer_loyalty_ledger(uuid, integer) to authenticated;

-- Owner AAL2 RPC: record a loyalty earn, redeem, or adjustment transaction.
create or replace function public.cbbs_owner_record_loyalty_transaction(
  p_customer_id uuid,
  p_transaction_type text,
  p_points integer,
  p_reference_note text default null,
  p_source_type text default 'manual',
  p_source_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_account_id uuid;
  v_balance integer;
  v_signed_points integer;
  v_expires_at timestamptz;
  v_tx_id uuid;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  if p_customer_id is null then
    raise exception using errcode = '22023', message = 'Customer ID is required';
  end if;
  if p_transaction_type not in ('earn', 'redeem', 'adjust') then
    raise exception using errcode = '22023', message = 'Transaction type must be earn, redeem, or adjust';
  end if;
  if p_points is null or p_points = 0 then
    raise exception using errcode = '22023', message = 'Points must be a non-zero integer';
  end if;
  if p_source_type not in ('appointment', 'training', 'event', 'referral', 'manual') then
    raise exception using errcode = '22023', message = 'Invalid loyalty source type';
  end if;

  if not exists (select 1 from public.customers where id = p_customer_id) then
    raise exception using errcode = 'P0002', message = 'Customer not found';
  end if;

  insert into public.loyalty_accounts(customer_id)
  values (p_customer_id)
  on conflict (customer_id) do nothing;

  select id into v_account_id
  from public.loyalty_accounts
  where customer_id = p_customer_id;

  perform pg_advisory_xact_lock(hashtext('cbbs-loyalty-account:' || v_account_id::text));

  select coalesce(sum(points), 0)::integer
  into v_balance
  from public.loyalty_transactions
  where loyalty_account_id = v_account_id;

  if p_transaction_type = 'earn' then
    v_signed_points := abs(p_points);
    v_expires_at := clock_timestamp() + interval '12 months';
  elsif p_transaction_type = 'redeem' then
    v_signed_points := -abs(p_points);
    if v_balance + v_signed_points < 0 then
      raise exception using errcode = '23514', message = 'Insufficient loyalty balance for redemption';
    end if;
    v_expires_at := null;
  else
    v_signed_points := p_points;
    if v_balance + v_signed_points < 0 then
      raise exception using errcode = '23514', message = 'Adjustment cannot make loyalty balance negative';
    end if;
    v_expires_at := case when v_signed_points > 0 then clock_timestamp() + interval '12 months' else null end;
  end if;

  insert into public.loyalty_transactions(
    loyalty_account_id, customer_id, transaction_type, points,
    source_type, source_id, expires_at, reference_note, created_by
  ) values (
    v_account_id,
    p_customer_id,
    p_transaction_type,
    v_signed_points,
    p_source_type,
    p_source_id,
    v_expires_at,
    nullif(btrim(coalesce(p_reference_note, '')), ''),
    auth.uid()
  )
  returning id into v_tx_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    auth.uid(),
    'loyalty.' || p_transaction_type,
    'loyalty_transaction',
    v_tx_id,
    jsonb_build_object(
      'customer_id', p_customer_id,
      'points', v_signed_points,
      'source_type', p_source_type,
      'expires_at', v_expires_at
    )
  );

  return v_tx_id;
end;
$$;

revoke all on function public.cbbs_owner_record_loyalty_transaction(uuid, text, integer, text, text, uuid) from public, anon, authenticated;
grant execute on function public.cbbs_owner_record_loyalty_transaction(uuid, text, integer, text, text, uuid) to authenticated;

-- Customer self-service RPC: read own loyalty balance and recent transactions.
create or replace function public.cbbs_customer_loyalty_summary()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_customer_id uuid;
  v_balance integer := 0;
  v_earned integer := 0;
  v_redeemed integer := 0;
  v_expired integer := 0;
  v_transactions jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Authentication required';
  end if;

  select id into v_customer_id
  from public.customers
  where auth_user_id = auth.uid()
  limit 1;

  if v_customer_id is null then
    return jsonb_build_object(
      'linked', false,
      'current_balance', 0,
      'lifetime_earned', 0,
      'lifetime_redeemed', 0,
      'lifetime_expired', 0,
      'transactions', '[]'::jsonb
    );
  end if;

  select
    coalesce(sum(points), 0)::integer,
    coalesce(sum(case when transaction_type = 'earn' then points else 0 end), 0)::integer,
    coalesce(abs(sum(case when transaction_type = 'redeem' then points else 0 end)), 0)::integer,
    coalesce(abs(sum(case when transaction_type = 'expire' then points else 0 end)), 0)::integer
  into v_balance, v_earned, v_redeemed, v_expired
  from public.loyalty_transactions
  where customer_id = v_customer_id;

  select coalesce(jsonb_agg(row_data order by created_at desc), '[]'::jsonb)
  into v_transactions
  from (
    select
      jsonb_build_object(
        'id', id,
        'transaction_type', transaction_type,
        'points', points,
        'source_type', source_type,
        'expires_at', expires_at,
        'reference_note', reference_note,
        'created_at', created_at
      ) as row_data,
      created_at
    from public.loyalty_transactions
    where customer_id = v_customer_id
    order by created_at desc
    limit 25
  ) recent;

  return jsonb_build_object(
    'linked', true,
    'current_balance', v_balance,
    'lifetime_earned', v_earned,
    'lifetime_redeemed', v_redeemed,
    'lifetime_expired', v_expired,
    'transactions', v_transactions
  );
end;
$$;

revoke all on function public.cbbs_customer_loyalty_summary() from public, anon, authenticated;
grant execute on function public.cbbs_customer_loyalty_summary() to authenticated;

commit;
