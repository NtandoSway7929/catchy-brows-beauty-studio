-- CBBS Phase 2j: serialize owner calendar-block writes with booking confirmation.
-- Active block changes use the same Johannesburg date-lock namespace as booking confirmation.
begin;

create or replace function app_private.guard_calendar_block_write()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_lock_start timestamptz;
  v_lock_end timestamptz;
begin
  -- Lock the union's bounding interval when an active block is moved. This may
  -- conservatively lock intervening dates, but guarantees ascending lock order
  -- and avoids deadlocks when two blocks are moved in opposite directions.
  if tg_op = 'INSERT' then
    if new.is_active then
      perform app_private.lock_calendar_interval(new.starts_at, new.ends_at);
    end if;
  elsif tg_op = 'DELETE' then
    if old.is_active then
      perform app_private.lock_calendar_interval(old.starts_at, old.ends_at);
    end if;
    return old;
  else
    if old.is_active and new.is_active then
      v_lock_start := least(old.starts_at, new.starts_at);
      v_lock_end := greatest(old.ends_at, new.ends_at);
      perform app_private.lock_calendar_interval(v_lock_start, v_lock_end);
    elsif old.is_active then
      perform app_private.lock_calendar_interval(old.starts_at, old.ends_at);
    elsif new.is_active then
      perform app_private.lock_calendar_interval(new.starts_at, new.ends_at);
    end if;
  end if;

  if tg_op <> 'DELETE' and new.is_active and exists (
    select 1
    from public.calendar_allocations ca
    where ca.status = 'reserved'
      and tstzrange(ca.starts_at, ca.ends_at, '[)')
          && tstzrange(new.starts_at, new.ends_at, '[)')
  ) then
    raise exception using
      errcode = '23P01',
      message = 'Calendar block overlaps an existing reserved booking';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function app_private.guard_calendar_block_write() from public, anon, authenticated;

create trigger trg_calendar_blocks_serialize_writes
before insert or update or delete on public.calendar_blocks
for each row execute function app_private.guard_calendar_block_write();

commit;
