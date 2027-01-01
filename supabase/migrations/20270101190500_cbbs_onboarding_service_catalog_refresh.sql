begin;

-- The onboarding form is the current source of truth for the public service menu.
-- Keep previous price versions for historic appointment snapshots and add the new
-- prices from 1 January 2027 rather than rewriting historical amounts.

insert into public.service_categories (slug, name, description, sort_order, is_published)
values ('skin-treatments', 'Skin treatments', null, 5, true)
on conflict (slug) do update
set name = excluded.name,
    sort_order = excluded.sort_order,
    is_published = true,
    updated_at = clock_timestamp();

update public.service_categories
set is_published = true,
    updated_at = clock_timestamp()
where slug in ('semi-permanent-eyebrows', 'nails', 'eyelashes', 'professional-makeup', 'skin-treatments');

update public.service_categories
set name = case slug
  when 'semi-permanent-eyebrows' then 'Semi-permanent eyebrows'
  when 'nails' then 'Nails'
  when 'eyelashes' then 'Eyelashes'
  when 'professional-makeup' then 'Make-up'
  when 'skin-treatments' then 'Skin treatments'
  else name
end,
updated_at = clock_timestamp()
where slug in ('semi-permanent-eyebrows', 'nails', 'eyelashes', 'professional-makeup', 'skin-treatments');

-- Retire older services that are not included in the latest onboarding menu.
update public.services
set is_active = false,
    requires_deposit = false,
    deposit_percentage = null,
    updated_at = clock_timestamp()
where slug not in (
  'microblading',
  'microshading',
  'combination',
  'nails',
  'individual-eyelashes',
  'professional-make-up',
  'facial',
  'dermaplaning'
);

-- Align the existing menu items with their current category and display names.
update public.services s
set category_id = c.id,
    name = v.name,
    is_active = true,
    requires_deposit = false,
    deposit_percentage = null,
    updated_at = clock_timestamp()
from public.service_categories c
join (values
  ('microblading', 'Microblading', 'semi-permanent-eyebrows'),
  ('microshading', 'Microshading', 'semi-permanent-eyebrows'),
  ('combination', 'Combination', 'semi-permanent-eyebrows'),
  ('nails', 'Nails', 'nails'),
  ('individual-eyelashes', 'Eyelashes', 'eyelashes'),
  ('professional-make-up', 'Make-up', 'professional-makeup')
) as v(slug, name, category_slug) on c.slug = v.category_slug
where s.slug = v.slug;

-- Add the two services not yet present in the live booking catalogue.
insert into public.services (
  category_id, slug, name, description, image_path,
  is_active, requires_deposit, deposit_percentage
)
select c.id, v.slug, v.name, null, null, true, false, null
from public.service_categories c
join (values
  ('facial', 'Facial'),
  ('dermaplaning', 'Dermaplaning')
) as v(slug, name) on true
where c.slug = 'skin-treatments'
on conflict (slug) do update
set category_id = excluded.category_id,
    name = excluded.name,
    is_active = true,
    requires_deposit = false,
    deposit_percentage = null,
    updated_at = clock_timestamp();

-- No deposit rules were supplied in the onboarding form.
update public.services
set requires_deposit = false,
    deposit_percentage = null,
    updated_at = clock_timestamp()
where slug in (
  'microblading', 'microshading', 'combination', 'nails',
  'individual-eyelashes', 'professional-make-up', 'facial', 'dermaplaning'
);

-- This onboarding form does not list add-ons or house calls. Retire the previously
-- seeded Matsulu house-call add-on without deleting its historical pricing.
update public.service_addons
set is_active = false,
    updated_at = clock_timestamp()
where slug = 'house-call-matsulu';

-- Close only currently open versions for the services being repriced.
update public.service_price_versions pv
set valid_until = date '2026-12-31'
from public.services s
where s.id = pv.service_id
  and s.slug in (
    'microblading', 'microshading', 'combination', 'nails',
    'individual-eyelashes', 'professional-make-up', 'facial', 'dermaplaning'
  )
  and pv.valid_until is null
  and pv.valid_from < date '2027-01-01';

insert into public.service_price_versions (
  service_id, price_label, minimum_amount, maximum_amount,
  currency, valid_from, source_note
)
select s.id, v.price_label, v.amount, v.amount, 'ZAR',
       date '2027-01-01',
       'CBBS business onboarding form received 2027-01-01'
from (values
  ('microblading', 'R800', 800::numeric),
  ('microshading', 'R1,000', 1000::numeric),
  ('combination', 'R2,000', 2000::numeric),
  ('nails', 'R180', 180::numeric),
  ('individual-eyelashes', 'R120', 120::numeric),
  ('professional-make-up', 'R300', 300::numeric),
  ('facial', 'R300', 300::numeric),
  ('dermaplaning', 'R280', 280::numeric)
) as v(slug, price_label, amount)
join public.services s on s.slug = v.slug
on conflict (service_id, valid_from) do update
set price_label = excluded.price_label,
    minimum_amount = excluded.minimum_amount,
    maximum_amount = excluded.maximum_amount,
    currency = excluded.currency,
    source_note = excluded.source_note;

commit;
