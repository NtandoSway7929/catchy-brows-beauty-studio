-- CBBS Phase 2l: controlled owner RPCs for calendar-block lifecycle.
-- Direct authenticated DML remains revoked; these RPCs preserve the owner dashboard's future path.
begin;

create or replace function public.cbbs_owner_create_calendar_block(
  p_title text,
  p_reason text,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_id uuid;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if nullif(btrim(p_title), '') is null or length(p_title) > 160 then
    raise exception using errcode = '22023', message = 'Calendar block title is required and must be 160 characters or fewer';
  end if;
  if length(coalesce(p_reason, '')) > 2000 then
    raise exception using errcode = '22023', message = 'Calendar block reason must be 2,000 characters or fewer';
  end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    raise exception using errcode = '22023', message = 'Calendar block end must be after its start';
  end if;

  insert into public.calendar_blocks(title, reason, starts_at, ends_at, is_active, created_by)
  values (btrim(p_title), nullif(btrim(p_reason), ''), p_starts_at, p_ends_at, true, auth.uid())
  returning id into v_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'calendar_block.created', 'calendar_block', v_id,
          jsonb_build_object('starts_at', p_starts_at, 'ends_at', p_ends_at));
  return v_id;
end;
$$;

create or replace function public.cbbs_owner_update_calendar_block(
  p_block_id uuid,
  p_title text,
  p_reason text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_is_active boolean
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_old public.calendar_blocks%rowtype;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if nullif(btrim(p_title), '') is null or length(p_title) > 160 then
    raise exception using errcode = '22023', message = 'Calendar block title is required and must be 160 characters or fewer';
  end if;
  if length(coalesce(p_reason, '')) > 2000 then
    raise exception using errcode = '22023', message = 'Calendar block reason must be 2,000 characters or fewer';
  end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    raise exception using errcode = '22023', message = 'Calendar block end must be after its start';
  end if;
  if p_is_active is null then
    raise exception using errcode = '22023', message = 'Calendar block active state is required';
  end if;

  select * into v_old from public.calendar_blocks where id = p_block_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Calendar block not found';
  end if;

  update public.calendar_blocks
  set title = btrim(p_title),
      reason = nullif(btrim(p_reason), ''),
      starts_at = p_starts_at,
      ends_at = p_ends_at,
      is_active = p_is_active
  where id = p_block_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'calendar_block.updated', 'calendar_block', p_block_id,
          jsonb_build_object(
            'previous_starts_at', v_old.starts_at,
            'previous_ends_at', v_old.ends_at,
            'previous_is_active', v_old.is_active,
            'starts_at', p_starts_at,
            'ends_at', p_ends_at,
            'is_active', p_is_active
          ));
  return p_block_id;
end;
$$;

create or replace function public.cbbs_owner_delete_calendar_block(p_block_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_old public.calendar_blocks%rowtype;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  select * into v_old from public.calendar_blocks where id = p_block_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Calendar block not found';
  end if;

  delete from public.calendar_blocks where id = p_block_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'calendar_block.deleted', 'calendar_block', p_block_id,
          jsonb_build_object('starts_at', v_old.starts_at, 'ends_at', v_old.ends_at, 'was_active', v_old.is_active));
  return p_block_id;
end;
$$;

revoke all on function public.cbbs_owner_create_calendar_block(text,text,timestamp with time zone,timestamp with time zone) from public, anon;
revoke all on function public.cbbs_owner_update_calendar_block(uuid,text,text,timestamp with time zone,timestamp with time zone,boolean) from public, anon;
revoke all on function public.cbbs_owner_delete_calendar_block(uuid) from public, anon;
grant execute on function public.cbbs_owner_create_calendar_block(text,text,timestamp with time zone,timestamp with time zone) to authenticated;
grant execute on function public.cbbs_owner_update_calendar_block(uuid,text,text,timestamp with time zone,timestamp with time zone,boolean) to authenticated;
grant execute on function public.cbbs_owner_delete_calendar_block(uuid) to authenticated;

commit;
