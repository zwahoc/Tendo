begin;

create table public.workspace_replacements (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  source_generation bigint not null check (source_generation > 0),
  target_generation bigint not null check (target_generation > 0),
  expected_profiles integer not null check (expected_profiles >= 0),
  expected_records integer not null check (expected_records >= 0),
  status text not null default 'staging' check (status in ('staging', 'promoted')),
  created_at timestamptz not null default now(),
  promoted_at timestamptz,
  foreign key (device_id, user_id) references public.tendo_devices(id, user_id) on delete cascade
);

create table public.workspace_replacement_profiles (
  replacement_id uuid not null references public.workspace_replacements(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  profile_id uuid not null,
  student_id text not null check (char_length(student_id) between 1 and 30),
  label text not null check (char_length(label) between 1 and 80),
  full_name text check (full_name is null or char_length(full_name) <= 160),
  preferred_device_id text check (preferred_device_id is null or char_length(preferred_device_id) <= 160),
  preferred_device_model text check (preferred_device_model is null or char_length(preferred_device_model) <= 160),
  primary key (replacement_id, profile_id),
  unique (replacement_id, student_id)
);

create table public.workspace_replacement_records (
  replacement_id uuid not null references public.workspace_replacements(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  profile_id uuid not null,
  entity_type text not null,
  entity_id text not null check (char_length(entity_id) between 1 and 200),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  primary key (replacement_id, profile_id, entity_type, entity_id),
  foreign key (replacement_id, profile_id)
    references public.workspace_replacement_profiles(replacement_id, profile_id)
    on delete cascade
);

alter table public.workspace_replacements enable row level security;
alter table public.workspace_replacement_profiles enable row level security;
alter table public.workspace_replacement_records enable row level security;
revoke all on table public.workspace_replacements, public.workspace_replacement_profiles, public.workspace_replacement_records from anon, authenticated;
grant select on table public.workspace_replacements, public.workspace_replacement_profiles, public.workspace_replacement_records to authenticated;

create policy workspace_replacements_select_own on public.workspace_replacements for select to authenticated using ((select auth.uid()) = user_id);
create policy workspace_replacement_profiles_select_own on public.workspace_replacement_profiles for select to authenticated using ((select auth.uid()) = user_id);
create policy workspace_replacement_records_select_own on public.workspace_replacement_records for select to authenticated using ((select auth.uid()) = user_id);

create or replace function public.begin_workspace_replacement(
  replacement_id uuid,
  device_id uuid,
  expected_profiles integer,
  expected_records integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  workspace public.tendo_workspaces%rowtype;
begin
  if current_user_id is null then raise exception 'Authentication is required.' using errcode = '42501'; end if;
  select * into workspace from public.tendo_workspaces where user_id = current_user_id for update;
  if not found then raise exception 'The Cloud Workspace is not initialized.' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.tendo_devices where id = device_id and user_id = current_user_id and generation = workspace.generation) then
    raise exception 'The replacement device is not registered to the active generation.' using errcode = '42501';
  end if;
  insert into public.workspace_replacements(id, user_id, device_id, source_generation, target_generation, expected_profiles, expected_records)
  values (replacement_id, current_user_id, device_id, workspace.generation, workspace.generation + 1, expected_profiles, expected_records);
  return jsonb_build_object('replacementId', replacement_id, 'sourceGeneration', workspace.generation, 'targetGeneration', workspace.generation + 1);
end;
$$;

create or replace function public.stage_workspace_profile(
  replacement_id uuid,
  profile_id uuid,
  student_id text,
  label text,
  full_name text,
  preferred_device_id text,
  preferred_device_model text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare current_user_id uuid := auth.uid();
begin
  if not exists (select 1 from public.workspace_replacements where id = replacement_id and user_id = current_user_id and status = 'staging') then
    raise exception 'The staged replacement is unavailable.' using errcode = '42501';
  end if;
  insert into public.workspace_replacement_profiles(replacement_id, user_id, profile_id, student_id, label, full_name, preferred_device_id, preferred_device_model)
  values (replacement_id, current_user_id, profile_id, student_id, label, full_name, preferred_device_id, preferred_device_model);
end;
$$;

create or replace function public.stage_workspace_record(
  replacement_id uuid,
  profile_id uuid,
  entity_type text,
  entity_id text,
  payload jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare current_user_id uuid := auth.uid();
begin
  if not exists (select 1 from public.workspace_replacements where id = replacement_id and user_id = current_user_id and status = 'staging') then
    raise exception 'The staged replacement is unavailable.' using errcode = '42501';
  end if;
  insert into public.workspace_replacement_records(replacement_id, user_id, profile_id, entity_type, entity_id, payload)
  values (replacement_id, current_user_id, profile_id, entity_type, entity_id, payload);
end;
$$;

create or replace function public.promote_workspace_replacement(replacement_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  replacement public.workspace_replacements%rowtype;
  workspace public.tendo_workspaces%rowtype;
  profile_count integer;
  record_count integer;
begin
  select * into replacement from public.workspace_replacements where id = replacement_id and user_id = current_user_id and status = 'staging' for update;
  if not found then raise exception 'The staged replacement is unavailable.' using errcode = 'P0002'; end if;
  select count(*) into profile_count from public.workspace_replacement_profiles where workspace_replacement_profiles.replacement_id = promote_workspace_replacement.replacement_id;
  select count(*) into record_count from public.workspace_replacement_records where workspace_replacement_records.replacement_id = promote_workspace_replacement.replacement_id;
  if profile_count <> replacement.expected_profiles or record_count <> replacement.expected_records then
    raise exception 'The staged replacement manifest is incomplete.' using errcode = '22023';
  end if;
  select * into workspace from public.tendo_workspaces where user_id = current_user_id for update;
  if workspace.generation <> replacement.source_generation then
    raise exception 'The Cloud Workspace changed while replacement was staged.' using errcode = '40001';
  end if;

  delete from public.tarumt_profiles where user_id = current_user_id;
  delete from public.tendo_devices where user_id = current_user_id and id <> replacement.device_id;
  update public.tendo_devices set generation = replacement.target_generation, last_seen_at = now() where user_id = current_user_id and id = replacement.device_id;

  insert into public.tarumt_profiles(id, user_id, student_id, label, full_name, preferred_device_id, preferred_device_model)
  select profile_id, current_user_id, student_id, label, full_name, preferred_device_id, preferred_device_model
  from public.workspace_replacement_profiles where workspace_replacement_profiles.replacement_id = promote_workspace_replacement.replacement_id;

  insert into public.workspace_records(user_id, tarumt_profile_id, entity_type, entity_id, generation, payload, revision, field_versions, updated_by_device_id)
  select current_user_id, profile_id, entity_type, entity_id, replacement.target_generation, payload, 1,
    private.field_versions_for(array(select jsonb_object_keys(payload)), 1), replacement.device_id
  from public.workspace_replacement_records where workspace_replacement_records.replacement_id = promote_workspace_replacement.replacement_id;

  insert into public.sync_changes(user_id, tarumt_profile_id, entity_type, entity_id, operation, revision, changed_fields, generation)
  select current_user_id, profile_id, entity_type, entity_id, 'upsert', 1,
    array(select jsonb_object_keys(payload)), replacement.target_generation
  from public.workspace_replacement_records where workspace_replacement_records.replacement_id = promote_workspace_replacement.replacement_id;

  update public.tendo_workspaces set generation = replacement.target_generation, updated_at = now(), reset_at = now() where user_id = current_user_id;
  update public.workspace_replacements set status = 'promoted', promoted_at = now() where id = replacement_id;
  return jsonb_build_object('generation', replacement.target_generation, 'profiles', profile_count, 'records', record_count);
end;
$$;

create or replace function public.erase_tendo_workspace(device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare current_user_id uuid := auth.uid(); workspace public.tendo_workspaces%rowtype; next_generation bigint;
begin
  select * into workspace from public.tendo_workspaces where user_id = current_user_id for update;
  if not found then raise exception 'The Cloud Workspace is not initialized.' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.tendo_devices where id = device_id and user_id = current_user_id and generation = workspace.generation) then
    raise exception 'That device cannot erase this Cloud Workspace.' using errcode = '42501';
  end if;
  next_generation := workspace.generation + 1;
  delete from public.tarumt_profiles where user_id = current_user_id;
  delete from public.tendo_devices where user_id = current_user_id;
  delete from public.workspace_replacements where user_id = current_user_id;
  update public.tendo_workspaces set generation = next_generation, updated_at = now(), reset_at = now() where user_id = current_user_id;
  return jsonb_build_object('generation', next_generation);
end;
$$;

revoke all on function public.begin_workspace_replacement(uuid,uuid,integer,integer) from public, anon;
revoke all on function public.stage_workspace_profile(uuid,uuid,text,text,text,text,text) from public, anon;
revoke all on function public.stage_workspace_record(uuid,uuid,text,text,jsonb) from public, anon;
revoke all on function public.promote_workspace_replacement(uuid) from public, anon;
revoke all on function public.erase_tendo_workspace(uuid) from public, anon;
grant execute on function public.begin_workspace_replacement(uuid,uuid,integer,integer) to authenticated;
grant execute on function public.stage_workspace_profile(uuid,uuid,text,text,text,text,text) to authenticated;
grant execute on function public.stage_workspace_record(uuid,uuid,text,text,jsonb) to authenticated;
grant execute on function public.promote_workspace_replacement(uuid) to authenticated;
grant execute on function public.erase_tendo_workspace(uuid) to authenticated;

update public.tendo_cloud_meta set schema_version = 6, updated_at = now() where singleton;

commit;
