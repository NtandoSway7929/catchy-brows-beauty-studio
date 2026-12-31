-- Training catalogue/schedule owner RPC authorization, capacity and commitment safeguards.
do $$
declare
  v_owner uuid := '81000000-0000-4000-8000-000000000001';
  v_non_owner uuid := '81000000-0000-4000-8000-000000000002';
  v_customer uuid;
  v_programme uuid;
  v_session uuid;
  v_enrolment uuid;
  v_start timestamptz := ((current_date + 45)::timestamp at time zone 'Africa/Johannesburg') + interval '09 hours';
  v_end timestamptz;
begin
  v_end := v_start + interval '4 hours';
  insert into auth.users(id,email) values
    (v_owner,'training-management-owner@example.invalid'),
    (v_non_owner,'training-management-non-owner@example.invalid');
  insert into public.user_roles(user_id,role) values(v_owner,'owner');
  insert into public.customers(full_name,email)
  values('Training Management Customer','training-management-customer@example.invalid')
  returning id into v_customer;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_non_owner::text,true);
  begin
    perform public.cbbs_owner_create_training_programme(
      'unauthorized-training','Unauthorized',null,null,null,false,false,100,false,true
    );
    raise exception 'Non-owner unexpectedly created a training programme';
  exception when sqlstate '42501' then null;
  end;
  reset role;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  v_programme := public.cbbs_owner_create_training_programme(
    'advanced-nails','Advanced Nails','Course description','Prior experience required',
    'Bring your kit',true,true,1500,false,true
  );
  perform public.cbbs_owner_update_training_programme(
    v_programme,'advanced-nails','Advanced Nail Techniques','Updated description',
    'Prior experience required','Studio materials included',true,true,1600,true,true
  );
  if not exists(select 1 from public.training_programmes where id=v_programme
    and is_published and fee_amount=1600 and name='Advanced Nail Techniques') then
    raise exception 'Training programme update did not persist';
  end if;

  v_session := public.cbbs_owner_create_training_session(
    v_programme,'March practical',current_date+45,v_start,v_end,3,null,'scheduled'
  );
  reset role;
  insert into public.training_enrolments(session_id,customer_id,seats_requested,status,confirmed_at)
  values(v_session,v_customer,2,'confirmed',clock_timestamp())
  returning id into v_enrolment;
  insert into public.calendar_allocations(training_enrolment_id,starts_at,ends_at,units)
  values(v_enrolment,v_start,v_end,2);

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  begin
    perform public.cbbs_owner_update_training_session(
      v_session,'March practical',current_date+45,v_start,v_end,1,null,'scheduled'
    );
    raise exception 'Capacity reduction below confirmed seats unexpectedly succeeded';
  exception when check_violation then null;
  end;

  begin
    perform public.cbbs_owner_update_training_session(
      v_session,'March practical',current_date+46,v_start+interval '1 day',
      v_end+interval '1 day',3,null,'scheduled'
    );
    raise exception 'Schedule change with confirmed enrolments unexpectedly succeeded';
  exception when check_violation then null;
  end;

  begin
    perform public.cbbs_owner_update_training_session(
      v_session,'March practical',current_date+45,v_start,v_end,3,null,'cancelled'
    );
    raise exception 'Cancellation with confirmed enrolments unexpectedly succeeded';
  exception when check_violation then null;
  end;

  perform public.cbbs_owner_update_training_session(
    v_session,'March practical',current_date+45,v_start,v_end,2,1700,'scheduled'
  );
  if not exists(select 1 from public.training_sessions where id=v_session and capacity=2 and fee_amount=1700) then
    raise exception 'Safe capacity/fee update did not persist';
  end if;
  reset role;

  if (select count(*) from public.audit_events
      where entity_type in ('training_programme','training_session')
        and entity_id in (v_programme,v_session)
        and action in ('training_programme.created','training_programme.updated',
                       'training_session.created','training_session.updated')) <> 4 then
    raise exception 'Training programme/session audit events are incomplete';
  end if;
end;
$$;
select 'CBBS training programme and session owner RPC tests passed' as result;
