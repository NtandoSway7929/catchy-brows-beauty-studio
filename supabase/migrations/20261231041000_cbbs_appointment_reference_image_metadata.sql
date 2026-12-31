-- Private metadata for the single optional customer reference image per appointment.
-- The bucket is private; file operations are performed only by trusted Edge Functions.
begin;

create table public.appointment_reference_images (
  appointment_id uuid primary key
    references public.appointments(id) on delete restrict,
  bucket_id text not null default 'appointment-references'
    check (bucket_id = 'appointment-references'),
  object_path text not null unique
    check (
      length(object_path) between 1 and 512
      and object_path like appointment_id::text || '/%'
    ),
  content_type text not null
    check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer not null
    check (size_bytes between 1 and 5242880),
  status text not null default 'pending'
    check (status in ('pending', 'ready', 'deletion_pending')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.appointment_reference_images enable row level security;

-- Never expose reference-image paths or metadata to browser roles.
revoke all privileges on table public.appointment_reference_images
  from public, anon, authenticated;
grant select, insert, update, delete on table public.appointment_reference_images
  to service_role;

comment on table public.appointment_reference_images is
  'Server-only metadata for one optional private customer reference image per appointment. Object content is stored in the private appointment-references bucket.';

commit;
