-- Private appointment reference images.
-- All Storage object operations remain backend-only until dedicated,
-- appointment-aware Worker endpoints are implemented and verified.
-- Do not add broad anon/authenticated policies to storage.objects.

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'appointment-references',
  'appointment-references',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Intentionally create no storage.objects policies.
-- Private bucket downloads and writes remain denied to anon/authenticated
-- callers. The trusted server-side service role can perform operations,
-- so future Worker handlers must enforce appointment ownership, status,
-- one-image-per-appointment, and deletion-on-completion before using it.
