begin;

create table public.tendo_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  generation bigint not null default 1 check (generation > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reset_at timestamptz
);

insert into public.tendo_workspaces(user_id)
select distinct user_id from public.tarumt_profiles
on conflict (user_id) do nothing;

insert into public.tendo_workspaces(user_id)
select distinct user_id from public.tendo_devices
on conflict (user_id) do nothing;

alter table public.tendo_devices
  add column generation bigint not null default 1 check (generation > 0);

alter table public.sync_mutations
  add column generation bigint not null default 1 check (generation > 0);

alter table public.sync_changes
  add column generation bigint not null default 1 check (generation > 0);

alter table public.sync_conflicts
  add column generation bigint not null default 1 check (generation > 0);

alter table public.planner_attachments
  add column source_device_id uuid references public.tendo_devices(id) on delete set null,
  add column source_device_label text check (source_device_label is null or char_length(source_device_label) <= 120),
  add column local_path text check (local_path is null or char_length(local_path) <= 2000);

create table public.workspace_records (
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  entity_type text not null check (entity_type in (
    'planner_item', 'course', 'planner_attachment', 'grade_course',
    'grade_component', 'grade_settings', 'manual_session', 'result_term_label',
    'class_session', 'attendance_receipt', 'attendance_course_summary',
    'attendance_type_total', 'attendance_detail_record', 'official_result_term',
    'official_result_course', 'exam_timetable_record'
  )),
  entity_id text not null check (char_length(entity_id) between 1 and 200),
  generation bigint not null check (generation > 0),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  revision bigint not null default 1 check (revision > 0),
  field_versions jsonb not null default '{}'::jsonb check (jsonb_typeof(field_versions) = 'object'),
  updated_by_device_id uuid references public.tendo_devices(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, tarumt_profile_id, entity_type, entity_id),
  foreign key (tarumt_profile_id, user_id)
    references public.tarumt_profiles(id, user_id)
    on delete cascade
);

create index workspace_records_owner_generation
  on public.workspace_records(user_id, generation, tarumt_profile_id, entity_type, updated_at);

alter table public.tendo_workspaces enable row level security;
alter table public.workspace_records enable row level security;
revoke all on table public.tendo_workspaces from anon, authenticated;
revoke all on table public.workspace_records from anon, authenticated;
grant select on table public.tendo_workspaces to authenticated;
grant select on table public.workspace_records to authenticated;

create policy tendo_workspaces_select_own
  on public.tendo_workspaces for select to authenticated
  using ((select auth.uid()) = user_id);

create policy workspace_records_select_own
  on public.workspace_records for select to authenticated
  using ((select auth.uid()) = user_id);

create or replace function private.workspace_record_payload(item public.workspace_records)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'entityType', item.entity_type,
    'entityId', item.entity_id,
    'generation', item.generation,
    'payload', item.payload,
    'revision', item.revision,
    'fieldVersions', item.field_versions,
    'deletedAt', item.deleted_at
  );
$$;

create or replace function public.get_tendo_workspace_state()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  workspace public.tendo_workspaces%rowtype;
begin
  if current_user_id is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  insert into public.tendo_workspaces(user_id) values (current_user_id)
  on conflict (user_id) do nothing;
  select * into workspace from public.tendo_workspaces where user_id = current_user_id;
  return jsonb_build_object(
    'userId', current_user_id,
    'generation', workspace.generation,
    'updatedAt', workspace.updated_at,
    'resetAt', workspace.reset_at
  );
end;
$$;

create or replace function public.register_tendo_device(
  device_id uuid,
  device_label text,
  device_platform text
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
  if current_user_id is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  if char_length(trim(device_label)) not between 1 and 80 then
    raise exception 'Device label must contain 1 to 80 characters.' using errcode = '22023';
  end if;
  if device_platform not in ('macos', 'windows', 'web') then
    raise exception 'Unsupported device platform.' using errcode = '22023';
  end if;

  insert into public.tendo_workspaces(user_id) values (current_user_id)
  on conflict (user_id) do nothing;
  select * into workspace from public.tendo_workspaces where user_id = current_user_id for update;

  insert into public.tendo_devices(id, user_id, label, platform, generation, last_seen_at)
  values (device_id, current_user_id, trim(device_label), device_platform, workspace.generation, now())
  on conflict (id) do update set
    label = excluded.label,
    platform = excluded.platform,
    generation = workspace.generation,
    last_seen_at = now()
  where tendo_devices.user_id = current_user_id;

  if not found then
    raise exception 'That device belongs to another Cloud account.' using errcode = '42501';
  end if;

  return jsonb_build_object('deviceId', device_id, 'generation', workspace.generation);
end;
$$;

create or replace function public.apply_workspace_record_mutation(
  mutation_id uuid,
  device_id uuid,
  tarumt_profile_id uuid,
  entity_type text,
  entity_id text,
  operation text,
  base_revision bigint,
  changed_fields text[],
  payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  workspace public.tendo_workspaces%rowtype;
  existing_device public.tendo_devices%rowtype;
  existing_mutation public.sync_mutations%rowtype;
  current_record public.workspace_records%rowtype;
  conflict_id uuid;
  conflict_fields text[] := '{}';
  applied_fields text[] := coalesce(changed_fields, '{}');
  next_revision bigint;
  next_payload jsonb;
  field_name text;
  result_payload jsonb;
begin
  if current_user_id is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  if operation not in ('create', 'update', 'delete') then
    raise exception 'Unsupported mutation operation.' using errcode = '22023';
  end if;
  if jsonb_typeof(payload) <> 'object' then
    raise exception 'Mutation payload must be an object.' using errcode = '22023';
  end if;

  select * into workspace from public.tendo_workspaces where user_id = current_user_id;
  if not found then
    raise exception 'The Cloud Workspace is not initialized.' using errcode = 'P0002';
  end if;
  select * into existing_device from public.tendo_devices
  where id = device_id and user_id = current_user_id;
  if not found then
    raise exception 'That device is not registered to the current user.' using errcode = '42501';
  end if;
  if existing_device.generation <> workspace.generation then
    raise exception 'This device belongs to an older Cloud Workspace generation.' using errcode = '40001';
  end if;
  if not exists (
    select 1 from public.tarumt_profiles
    where id = tarumt_profile_id and user_id = current_user_id
  ) then
    raise exception 'That TARUMT Profile is not owned by the current user.' using errcode = '42501';
  end if;

  select * into existing_mutation from public.sync_mutations
  where sync_mutations.mutation_id = apply_workspace_record_mutation.mutation_id
    and user_id = current_user_id;
  if found then return existing_mutation.result_payload; end if;

  select * into current_record from public.workspace_records
  where user_id = current_user_id
    and workspace_records.tarumt_profile_id = apply_workspace_record_mutation.tarumt_profile_id
    and workspace_records.entity_type = apply_workspace_record_mutation.entity_type
    and workspace_records.entity_id = apply_workspace_record_mutation.entity_id
  for update;

  if operation = 'create' then
    if found and current_record.deleted_at is null then
      raise exception 'A Cloud Record with that ID already exists.' using errcode = '23505';
    end if;
    if base_revision is not null then
      raise exception 'Create mutations cannot have a base revision.' using errcode = '22023';
    end if;
    applied_fields := array(select jsonb_object_keys(payload));
    insert into public.workspace_records(
      user_id, tarumt_profile_id, entity_type, entity_id, generation, payload,
      revision, field_versions, updated_by_device_id, created_at, updated_at, deleted_at
    ) values (
      current_user_id, tarumt_profile_id, entity_type, entity_id, workspace.generation,
      payload, 1, private.field_versions_for(applied_fields, 1), device_id, now(), now(), null
    )
    on conflict on constraint workspace_records_pkey do update set
      generation = excluded.generation,
      payload = excluded.payload,
      revision = workspace_records.revision + 1,
      field_versions = workspace_records.field_versions || private.field_versions_for(applied_fields, workspace_records.revision + 1),
      updated_by_device_id = excluded.updated_by_device_id,
      updated_at = now(),
      deleted_at = null
    returning * into current_record;
  else
    if not found or current_record.deleted_at is not null then
      raise exception 'The Cloud Record does not exist.' using errcode = 'P0002';
    end if;
    if base_revision is null or base_revision <= 0 or base_revision > current_record.revision then
      raise exception 'Update and delete mutations require a valid base revision.' using errcode = '22023';
    end if;

    if operation = 'delete' and current_record.revision > base_revision then
      conflict_fields := array['deletedAt'];
    elsif operation = 'update' then
      select coalesce(array_agg(candidate order by candidate), '{}') into conflict_fields
      from unnest(changed_fields) candidate
      where coalesce((current_record.field_versions ->> candidate)::bigint, 0) > base_revision;
    end if;

    if cardinality(conflict_fields) > 0 then
      conflict_id := gen_random_uuid();
      result_payload := jsonb_build_object(
        'result', 'conflict',
        'conflictId', conflict_id,
        'entityType', entity_type,
        'entityId', entity_id,
        'cloudRevision', current_record.revision,
        'overlappingFields', conflict_fields,
        'cloudPayload', private.workspace_record_payload(current_record)
      );
      insert into public.sync_mutations(
        mutation_id, user_id, device_id, tarumt_profile_id, entity_type, entity_id,
        operation, base_revision, changed_fields, result, result_payload, generation
      ) values (
        mutation_id, current_user_id, device_id, tarumt_profile_id, entity_type,
        entity_id, operation, base_revision, changed_fields, 'conflict', result_payload,
        workspace.generation
      );
      insert into public.sync_conflicts(
        id, mutation_id, user_id, device_id, tarumt_profile_id, entity_type,
        entity_id, operation, base_revision, cloud_revision, changed_fields,
        local_payload, cloud_payload, generation
      ) values (
        conflict_id, mutation_id, current_user_id, device_id, tarumt_profile_id,
        entity_type, entity_id, operation, base_revision, current_record.revision,
        conflict_fields, payload, current_record.payload, workspace.generation
      );
      return result_payload;
    end if;

    next_revision := current_record.revision + 1;
    if operation = 'delete' then
      applied_fields := array['deletedAt'];
      update public.workspace_records set
        revision = next_revision,
        field_versions = field_versions || private.field_versions_for(applied_fields, next_revision),
        updated_by_device_id = device_id,
        updated_at = now(),
        deleted_at = now()
      where user_id = current_user_id
        and workspace_records.tarumt_profile_id = apply_workspace_record_mutation.tarumt_profile_id
        and workspace_records.entity_type = apply_workspace_record_mutation.entity_type
        and workspace_records.entity_id = apply_workspace_record_mutation.entity_id
      returning * into current_record;
    else
      next_payload := current_record.payload;
      foreach field_name in array changed_fields loop
        if payload ? field_name then
          next_payload := jsonb_set(next_payload, array[field_name], payload -> field_name, true);
        else
          next_payload := next_payload - field_name;
        end if;
      end loop;
      update public.workspace_records set
        payload = next_payload,
        revision = next_revision,
        field_versions = field_versions || private.field_versions_for(changed_fields, next_revision),
        updated_by_device_id = device_id,
        updated_at = now(),
        deleted_at = null
      where user_id = current_user_id
        and workspace_records.tarumt_profile_id = apply_workspace_record_mutation.tarumt_profile_id
        and workspace_records.entity_type = apply_workspace_record_mutation.entity_type
        and workspace_records.entity_id = apply_workspace_record_mutation.entity_id
      returning * into current_record;
    end if;
  end if;

  insert into public.sync_changes(
    user_id, tarumt_profile_id, entity_type, entity_id, operation, revision,
    changed_fields, generation
  ) values (
    current_user_id, tarumt_profile_id, entity_type, entity_id,
    case when operation = 'delete' then 'delete' else 'upsert' end,
    current_record.revision, applied_fields, workspace.generation
  );

  result_payload := jsonb_build_object(
    'result', 'applied',
    'entityType', entity_type,
    'entityId', entity_id,
    'revision', current_record.revision,
    'payload', private.workspace_record_payload(current_record)
  );
  insert into public.sync_mutations(
    mutation_id, user_id, device_id, tarumt_profile_id, entity_type, entity_id,
    operation, base_revision, changed_fields, applied_revision, result,
    result_payload, generation
  ) values (
    mutation_id, current_user_id, device_id, tarumt_profile_id, entity_type,
    entity_id, operation, base_revision, applied_fields, current_record.revision,
    'applied', result_payload, workspace.generation
  );
  return result_payload;
end;
$$;

revoke all on function public.get_tendo_workspace_state() from public, anon;
revoke all on function public.register_tendo_device(uuid, text, text) from public, anon;
revoke all on function public.apply_workspace_record_mutation(uuid, uuid, uuid, text, text, text, bigint, text[], jsonb) from public, anon;
grant execute on function public.get_tendo_workspace_state() to authenticated;
grant execute on function public.register_tendo_device(uuid, text, text) to authenticated;
grant execute on function public.apply_workspace_record_mutation(uuid, uuid, uuid, text, text, text, bigint, text[], jsonb) to authenticated;

insert into public.workspace_records(
  user_id, tarumt_profile_id, entity_type, entity_id, generation, payload,
  revision, field_versions, updated_by_device_id, created_at, updated_at, deleted_at
)
select
  item.user_id,
  item.tarumt_profile_id,
  'planner_item',
  item.id::text,
  workspace.generation,
  private.planner_item_payload(item) - 'revision' - 'fieldVersions' - 'deletedAt',
  item.revision,
  item.field_versions,
  item.updated_by_device_id,
  item.created_at,
  item.updated_at,
  item.deleted_at
from public.planner_items item
join public.tendo_workspaces workspace on workspace.user_id = item.user_id
on conflict (user_id, tarumt_profile_id, entity_type, entity_id) do nothing;

update public.tendo_cloud_meta
set schema_version = 4, updated_at = now()
where singleton;

commit;
