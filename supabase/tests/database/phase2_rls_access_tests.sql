-- Execute after the foundation migration and assertion script as postgres.
insert into public.service_categories (slug, name, is_published)
values ('ci-public-category', 'CI public category', true);

insert into auth.users (id, email) values
  ('10000000-0000-4000-8000-000000000001', 'owner@example.invalid'),
  ('20000000-0000-4000-8000-000000000002', 'customer@example.invalid');

insert into public.user_roles (user_id, role) values
  ('10000000-0000-4000-8000-000000000001', 'owner'),
  ('20000000-0000-4000-8000-000000000002', 'customer');

-- Anonymous visitors can read only published catalogue categories.
set role anon;
do $$
declare visible_count integer;
begin
  select count(*) into visible_count from public.service_categories;
  if visible_count <> 6 then
    raise exception 'anon should see the five published onboarding categories plus the isolated CI fixture category; saw %', visible_count;
  end if;

  if (
    select count(*)
    from public.service_categories
    where slug in ('semi-permanent-eyebrows','nails','eyelashes','professional-makeup','skin-treatments')
  ) <> 5 then
    raise exception 'anon cannot read the complete published onboarding category set';
  end if;
end;
$$;
reset role;

-- An authenticated user without the owner role must not read business records.
set request.jwt.claim.sub = '20000000-0000-4000-8000-000000000002';
set role authenticated;
do $$
begin
  if app_private.is_owner() then
    raise exception 'non-owner unexpectedly resolves as owner';
  end if;
  if exists (select 1 from public.user_roles) then
    raise exception 'non-owner can read user_roles';
  end if;
  if exists (select 1 from public.customers) then
    raise exception 'non-owner can read customers';
  end if;

  -- Authenticated users must not be able to grant themselves the owner role.
  begin
    insert into public.user_roles (user_id, role)
    values (auth.uid(), 'owner');
    raise exception 'non-owner unexpectedly inserted an owner role';
  exception
    when insufficient_privilege then null;
  end;

  if exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = 'owner'
  ) then
    raise exception 'non-owner self-elevation persisted';
  end if;
end;
$$;
reset role;

-- The verified owner can pass the owner predicate and read protected records.
set request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
set role authenticated;
do $$
declare
  current_uid uuid;
begin
  current_uid := auth.uid();
  if not app_private.is_owner() then
    raise exception 'owner role did not resolve; auth.uid=% current_user=%', current_uid, current_user;
  end if;
  if not exists (
    select 1 from public.user_roles
    where user_id = current_uid and role = 'owner'
  ) then
    raise exception 'owner cannot read their own owner-role record';
  end if;
  if not exists (
    select 1 from public.user_roles
    where user_id = '20000000-0000-4000-8000-000000000002'
      and role = 'customer'
  ) then
    raise exception 'owner cannot read another user role record';
  end if;
end;
$$;
reset role;
