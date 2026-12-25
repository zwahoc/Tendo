begin;

alter table public.tarumt_profiles
  add column full_name text check (full_name is null or char_length(full_name) <= 160),
  add column preferred_device_id text check (preferred_device_id is null or char_length(preferred_device_id) <= 160),
  add column preferred_device_model text check (preferred_device_model is null or char_length(preferred_device_model) <= 160);

update public.tendo_cloud_meta
set schema_version = 5, updated_at = now()
where singleton;

commit;
