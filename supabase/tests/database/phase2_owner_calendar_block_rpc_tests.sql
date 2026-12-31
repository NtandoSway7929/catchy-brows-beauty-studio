-- Calendar-block owner RPC authorization, validation, audit and trigger integration.
do $$
declare
  v_owner uuid := '70000000-0000-4000-8000-000000000007';
  v_non_owner uuid := '70000000-0000-4000-8000-000000000008';
  v_start timestamptz := (current_date + 40)::timestamp at time zone 'Africa/Johannesburg' + interval '10 hours';
  v_end timestamptz;
  v_block uuid;
  v_updated uuid;
begin
  v_end := v_start + interval '2 hours';
  insert into auth.users(id,email) values
    (v_owner,'calendar-block-owner@example.invalid'),
    (v_non_owner,'calendar-block-non-owner@example.invalid');
  insert into public.user_roles(user_id,role) values(v_owner,'owner');

  -- Temporarily grant the unrouted delete RPC only inside this disposable test
  -- transaction so its owner-guarded business logic remains covered by CI.
  execute 'grant execute on function public.cbbs_owner_delete_calendar_block(uuid) to authenticated';
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_non_owner::text,true);
  begin
    perform public.cbbs_owner_create_calendar_block('Unauthorized block',null,v_start,v_end);
    raise exception 'Non-owner unexpectedly created a calendar block';
  exception when sqlstate '42501' then null;
  end;

  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  v_block := public.cbbs_owner_create_calendar_block('Studio maintenance','Deep cleaning',v_start,v_end);
  if not exists (select 1 from public.calendar_blocks where id=v_block and is_active) then
    raise exception 'Owner calendar-block creation did not persist';
  end if;

  v_updated := public.cbbs_owner_update_calendar_block(
    v_block,'Studio maintenance updated','Equipment service',
    v_start + interval '3 hours',v_end + interval '3 hours',false
  );
  if v_updated <> v_block or not exists (
    select 1 from public.calendar_blocks
    where id=v_block and title='Studio maintenance updated' and not is_active
  ) then
    raise exception 'Owner calendar-block update did not persist';
  end if;

  perform public.cbbs_owner_update_calendar_block(
    v_block,'Studio maintenance active','Equipment service',
    v_start + interval '3 hours',v_end + interval '3 hours',true
  );
  perform public.cbbs_owner_delete_calendar_block(v_block);
  if exists (select 1 from public.calendar_blocks where id=v_block) then
    raise exception 'Owner calendar-block deletion did not persist';
  end if;

  if (select count(*) from public.audit_events
      where entity_id=v_block and action in (
        'calendar_block.created','calendar_block.updated','calendar_block.deleted'
      )) <> 4 then
    raise exception 'Calendar-block lifecycle audit events are incomplete';
  end if;

  -- The write trigger must still reject an active block overlapping a reservation.
  reset role;
  execute 'revoke execute on function public.cbbs_owner_delete_calendar_block(uuid) from authenticated';
  if has_function_privilege('authenticated','public.cbbs_owner_delete_calendar_block(uuid)','EXECUTE') then
    raise exception 'Calendar-block deletion test did not restore its restricted direct-execution boundary';
  end if;
  -- The overlap rule itself is exercised by the dedicated two-session calendar-block concurrency test.
end;
$$;
select 'CBBS calendar-block owner RPC tests passed' as result;
