-- Owner calendar-block manager read: owner scope, time window and pagination.
begin;

do $cbbs_owner_calendar_block_list_tests$
declare
  v_owner_id uuid := '55000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '55000000-0000-4000-8000-000000000002';
  v_from timestamptz := now() + interval '30 days';
  v_to timestamptz;
  v_active_id uuid := '55000000-0000-4000-8000-000000000010';
  v_inactive_id uuid := '55000000-0000-4000-8000-000000000011';
  v_outside_id uuid := '55000000-0000-4000-8000-000000000012';
  v_row record;
  v_active_seen boolean := false;
  v_inactive_seen boolean := false;
  v_count integer := 0;
begin
  v_to := v_from + interval '7 days';
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'calendar-block-list-owner@example.invalid',clock_timestamp()),
    (v_non_owner_id,'calendar-block-list-non-owner@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values(v_owner_id,'owner');

  insert into public.calendar_blocks(id,title,reason,starts_at,ends_at,is_active)
  values
    (v_active_id,'Active staff break','Owner-only internal note',
     v_from - interval '1 hour',v_from + interval '1 hour',true),
    (v_inactive_id,'Inactive maintenance','Previously cancelled maintenance',
     v_from + interval '2 days',v_from + interval '2 days 2 hours',false),
    (v_outside_id,'Outside window','Must not be included',
     v_to,v_to + interval '1 hour',true);

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);

  for v_row in
    select * from public.cbbs_owner_list_calendar_blocks(v_from,v_to,50,0)
  loop
    v_count := v_count + 1;
    if v_row.block_id = v_active_id then
      v_active_seen := true;
      if v_row.title <> 'Active staff break'
         or v_row.reason <> 'Owner-only internal note'
         or not v_row.is_active
         or v_row.ends_at <> v_from + interval '1 hour' then
        raise exception 'Active block projection did not preserve manager fields';
      end if;
    elsif v_row.block_id = v_inactive_id then
      v_inactive_seen := true;
      if v_row.title <> 'Inactive maintenance'
         or v_row.reason <> 'Previously cancelled maintenance'
         or v_row.is_active then
        raise exception 'Inactive block was not retained for reactivation';
      end if;
    elsif v_row.block_id = v_outside_id then
      raise exception 'Calendar block outside the requested interval was returned';
    end if;
  end loop;

  if v_count <> 2 or not v_active_seen or not v_inactive_seen then
    raise exception 'Owner block manager omitted an overlapping or inactive block';
  end if;

  if (select block_id from public.cbbs_owner_list_calendar_blocks(v_from,v_to,1,0)) <> v_active_id
     or (select block_id from public.cbbs_owner_list_calendar_blocks(v_from,v_to,1,1)) <> v_inactive_id then
    raise exception 'Calendar-block manager pagination is not stable and chronological';
  end if;

  begin
    perform * from public.cbbs_owner_list_calendar_blocks(v_from,v_from,50,0);
    raise exception 'Empty calendar-block interval unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform * from public.cbbs_owner_list_calendar_blocks(v_from,v_from + interval '367 days',50,0);
    raise exception 'Calendar-block interval beyond 366 days unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform * from public.cbbs_owner_list_calendar_blocks(v_from,v_to,0,0);
    raise exception 'Invalid calendar-block page size unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_non_owner_id::text,true);
  begin
    perform * from public.cbbs_owner_list_calendar_blocks(v_from,v_to,50,0);
    raise exception 'Non-owner unexpectedly listed owner calendar blocks';
  exception when insufficient_privilege then null;
  end;

  reset role;
  if has_function_privilege('anon',
       'public.cbbs_owner_list_calendar_blocks(timestamp with time zone,timestamp with time zone,integer,integer)',
       'EXECUTE') then
    raise exception 'Anonymous role unexpectedly has execute privilege on calendar-block list';
  end if;
end;
$cbbs_owner_calendar_block_list_tests$;

rollback;

select 'CBBS owner calendar-block list tests passed' as result;
