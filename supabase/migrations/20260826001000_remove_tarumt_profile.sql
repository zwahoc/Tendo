begin;

create or replace function public.remove_tarumt_profile(profile_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  profile public.tarumt_profiles%rowtype;
begin
  if current_user_id is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  select * into profile
  from public.tarumt_profiles
  where id = profile_id and user_id = current_user_id
  for update;

  if not found then
    raise exception 'That TARUMT Profile does not exist in this Cloud Workspace.' using errcode = 'P0002';
  end if;

  delete from public.tarumt_profiles
  where id = profile_id and user_id = current_user_id;

  return jsonb_build_object(
    'profileId', profile.id,
    'studentId', profile.student_id,
    'removed', true
  );
end;
$$;

revoke all on function public.remove_tarumt_profile(uuid) from public, anon;
grant execute on function public.remove_tarumt_profile(uuid) to authenticated;

update public.tendo_cloud_meta
set schema_version = 10, updated_at = now()
where singleton;

commit;
