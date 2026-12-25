begin;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.field_versions_for(
  fields text[],
  target_revision bigint
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(field_name, target_revision), '{}'::jsonb)
  from unnest(fields) as field_name;
$$;

create or replace function private.planner_item_payload(item public.planner_items)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', item.id,
    'type', item.type,
    'title', item.title,
    'courseCode', item.course_code,
    'dueDate', item.due_date,
    'dueTime', item.due_time,
    'priority', item.priority,
    'status', item.status,
    'notes', item.notes,
    'link', item.reference_url,
    'submissionUrl', item.submission_url,
    'pinnedAt', item.pinned_at,
    'createdAt', item.created_at,
    'updatedAt', item.updated_at,
    'deletedAt', item.deleted_at,
    'revision', item.revision,
    'fieldVersions', item.field_versions
  );
$$;

create or replace function public.apply_planner_mutation(
  mutation_id uuid,
  device_id uuid,
  tarumt_profile_id uuid,
  entity_id uuid,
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
  existing_mutation public.sync_mutations%rowtype;
  current_item public.planner_items%rowtype;
  evicted_item public.planner_items%rowtype;
  conflict_id uuid;
  conflict_fields text[] := '{}';
  applied_fields text[] := changed_fields;
  next_revision bigint;
  result_payload jsonb;
  allowed_fields constant text[] := array[
    'type', 'title', 'courseCode', 'dueDate', 'dueTime', 'priority',
    'status', 'notes', 'link', 'submissionUrl', 'pinnedAt'
  ];
begin
  if current_user_id is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  if jsonb_typeof(payload) <> 'object' then
    raise exception 'Planner mutation payload must be an object.' using errcode = '22023';
  end if;

  if operation not in ('create', 'update', 'delete') then
    raise exception 'Unsupported Planner mutation operation.' using errcode = '22023';
  end if;

  if changed_fields is null or not changed_fields <@ allowed_fields then
    raise exception 'Planner mutation contains unsupported fields.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.tendo_devices
    where id = device_id and user_id = current_user_id
  ) then
    raise exception 'That device is not registered to the current user.' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.tarumt_profiles
    where id = tarumt_profile_id and user_id = current_user_id
  ) then
    raise exception 'That TARUMT profile is not owned by the current user.' using errcode = '42501';
  end if;

  select * into existing_mutation
  from public.sync_mutations
  where sync_mutations.mutation_id = apply_planner_mutation.mutation_id
    and user_id = current_user_id;

  if found then
    return existing_mutation.result_payload;
  end if;

  select * into current_item
  from public.planner_items
  where id = entity_id and user_id = current_user_id
  for update;

  if operation = 'create' then
    if found then
      raise exception 'A Planner item with that ID already exists.' using errcode = '23505';
    end if;
    if base_revision is not null then
      raise exception 'Create mutations cannot have a base revision.' using errcode = '22023';
    end if;

    applied_fields := allowed_fields;
    insert into public.planner_items (
      id, user_id, tarumt_profile_id, type, title, course_code, due_date,
      due_time, priority, status, notes, reference_url, submission_url,
      pinned_at, revision, field_versions, updated_by_device_id,
      created_at, updated_at, deleted_at
    ) values (
      entity_id,
      current_user_id,
      tarumt_profile_id,
      payload ->> 'type',
      payload ->> 'title',
      nullif(payload ->> 'courseCode', ''),
      (payload ->> 'dueDate')::date,
      nullif(payload ->> 'dueTime', '')::time,
      payload ->> 'priority',
      payload ->> 'status',
      coalesce(payload ->> 'notes', ''),
      nullif(payload ->> 'link', ''),
      nullif(payload ->> 'submissionUrl', ''),
      case
        when payload ->> 'status' in ('submitted', 'graded') then null
        when nullif(payload ->> 'pinnedAt', '') is null then null
        else now()
      end,
      1,
      private.field_versions_for(applied_fields, 1),
      device_id,
      coalesce(nullif(payload ->> 'createdAt', '')::timestamptz, now()),
      now(),
      null
    ) returning * into current_item;

    next_revision := 1;
  else
    if not found then
      raise exception 'The Planner item does not exist.' using errcode = 'P0002';
    end if;
    if base_revision is null or base_revision <= 0 then
      raise exception 'Update and delete mutations require a base revision.' using errcode = '22023';
    end if;
    if base_revision > current_item.revision then
      raise exception 'The base revision is newer than the Cloud Record.' using errcode = '22023';
    end if;

    if operation = 'delete' and current_item.revision > base_revision then
      conflict_fields := array['deletedAt'];
    elsif operation = 'update' then
      select coalesce(array_agg(field_name order by field_name), '{}')
      into conflict_fields
      from unnest(changed_fields) as field_name
      where coalesce((current_item.field_versions ->> field_name)::bigint, 0) > base_revision;
    end if;

    if cardinality(conflict_fields) > 0 then
      conflict_id := gen_random_uuid();
      result_payload := jsonb_build_object(
        'result', 'conflict',
        'conflictId', conflict_id,
        'entityType', 'planner_item',
        'entityId', entity_id,
        'cloudRevision', current_item.revision,
        'overlappingFields', conflict_fields,
        'cloudPayload', private.planner_item_payload(current_item)
      );

      insert into public.sync_mutations (
        mutation_id, user_id, device_id, tarumt_profile_id, entity_type,
        entity_id, operation, base_revision, changed_fields, applied_revision,
        result, result_payload
      ) values (
        mutation_id, current_user_id, device_id, tarumt_profile_id, 'planner_item',
        entity_id::text, operation, base_revision, changed_fields, null,
        'conflict', result_payload
      );

      insert into public.sync_conflicts (
        id, mutation_id, user_id, device_id, tarumt_profile_id, entity_type,
        entity_id, operation, base_revision, cloud_revision, changed_fields,
        local_payload, cloud_payload
      ) values (
        conflict_id, mutation_id, current_user_id, device_id, tarumt_profile_id,
        'planner_item', entity_id::text, operation, base_revision, current_item.revision,
        conflict_fields, payload, private.planner_item_payload(current_item)
      );

      return result_payload;
    end if;

    next_revision := current_item.revision + 1;

    if operation = 'delete' then
      applied_fields := array['deletedAt'];
      update public.planner_items
      set deleted_at = now(),
          pinned_at = null,
          revision = next_revision,
          field_versions = field_versions || private.field_versions_for(array['deletedAt', 'pinnedAt'], next_revision),
          updated_by_device_id = device_id,
          updated_at = now()
      where id = entity_id and user_id = current_user_id
      returning * into current_item;
    else
      if 'status' = any(changed_fields) and current_item.pinned_at is not null then
        applied_fields := array_append(applied_fields, 'pinnedAt');
      end if;

      update public.planner_items
      set type = case when 'type' = any(changed_fields) then payload ->> 'type' else type end,
          title = case when 'title' = any(changed_fields) then payload ->> 'title' else title end,
          course_code = case when 'courseCode' = any(changed_fields) then nullif(payload ->> 'courseCode', '') else course_code end,
          due_date = case when 'dueDate' = any(changed_fields) then (payload ->> 'dueDate')::date else due_date end,
          due_time = case when 'dueTime' = any(changed_fields) then nullif(payload ->> 'dueTime', '')::time else due_time end,
          priority = case when 'priority' = any(changed_fields) then payload ->> 'priority' else priority end,
          status = case when 'status' = any(changed_fields) then payload ->> 'status' else status end,
          notes = case when 'notes' = any(changed_fields) then coalesce(payload ->> 'notes', '') else notes end,
          reference_url = case when 'link' = any(changed_fields) then nullif(payload ->> 'link', '') else reference_url end,
          submission_url = case when 'submissionUrl' = any(changed_fields) then nullif(payload ->> 'submissionUrl', '') else submission_url end,
          pinned_at = case
            when ('status' = any(changed_fields) and payload ->> 'status' in ('submitted', 'graded')) then null
            when 'pinnedAt' = any(changed_fields) and nullif(payload ->> 'pinnedAt', '') is not null then now()
            when 'pinnedAt' = any(changed_fields) then null
            else pinned_at
          end,
          deleted_at = null,
          revision = next_revision,
          field_versions = field_versions || private.field_versions_for(applied_fields, next_revision),
          updated_by_device_id = device_id,
          updated_at = now()
      where id = entity_id and user_id = current_user_id
      returning * into current_item;
    end if;
  end if;

  insert into public.sync_changes (
    user_id, tarumt_profile_id, entity_type, entity_id, operation,
    revision, changed_fields
  ) values (
    current_user_id, tarumt_profile_id, 'planner_item', entity_id::text,
    case when operation = 'delete' then 'delete' else 'upsert' end,
    current_item.revision, applied_fields
  );

  while (
    select count(*) > 3
    from public.planner_items
    where user_id = current_user_id
      and planner_items.tarumt_profile_id = apply_planner_mutation.tarumt_profile_id
      and pinned_at is not null
      and deleted_at is null
      and status in ('planned', 'started')
  ) loop
    select * into evicted_item
    from public.planner_items
    where user_id = current_user_id
      and planner_items.tarumt_profile_id = apply_planner_mutation.tarumt_profile_id
      and pinned_at is not null
      and deleted_at is null
      and status in ('planned', 'started')
    order by pinned_at asc, updated_at asc, id asc
    limit 1
    for update;

    update public.planner_items
    set pinned_at = null,
        revision = evicted_item.revision + 1,
        field_versions = field_versions || private.field_versions_for(array['pinnedAt'], evicted_item.revision + 1),
        updated_by_device_id = device_id,
        updated_at = now()
    where id = evicted_item.id and user_id = current_user_id;

    insert into public.sync_changes (
      user_id, tarumt_profile_id, entity_type, entity_id, operation,
      revision, changed_fields
    ) values (
      current_user_id, tarumt_profile_id, 'planner_item', evicted_item.id::text,
      'upsert', evicted_item.revision + 1, array['pinnedAt']
    );
  end loop;

  result_payload := jsonb_build_object(
    'result', 'applied',
    'entityType', 'planner_item',
    'entityId', entity_id,
    'revision', current_item.revision,
    'payload', private.planner_item_payload(current_item)
  );

  insert into public.sync_mutations (
    mutation_id, user_id, device_id, tarumt_profile_id, entity_type,
    entity_id, operation, base_revision, changed_fields, applied_revision,
    result, result_payload
  ) values (
    mutation_id, current_user_id, device_id, tarumt_profile_id, 'planner_item',
    entity_id::text, operation, base_revision, applied_fields, current_item.revision,
    'applied', result_payload
  );

  return result_payload;
end;
$$;

create or replace function public.resolve_planner_conflict(
  conflict_id uuid,
  resolution text,
  resolution_mutation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  conflict_record public.sync_conflicts%rowtype;
  current_item public.planner_items%rowtype;
  resolution_result jsonb;
begin
  if current_user_id is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  if resolution not in ('local', 'cloud') then
    raise exception 'Conflict resolution must be local or cloud.' using errcode = '22023';
  end if;

  select * into conflict_record
  from public.sync_conflicts
  where id = conflict_id
    and user_id = current_user_id
    and status = 'pending'
  for update;

  if not found then
    raise exception 'That pending Sync Conflict does not exist.' using errcode = 'P0002';
  end if;
  if conflict_record.entity_type <> 'planner_item' then
    raise exception 'That conflict is not a Planner conflict.' using errcode = '22023';
  end if;

  select * into current_item
  from public.planner_items
  where id = conflict_record.entity_id::uuid
    and user_id = current_user_id
  for update;

  if not found then
    raise exception 'The Planner Cloud Record no longer exists.' using errcode = 'P0002';
  end if;

  if resolution = 'cloud' then
    update public.sync_conflicts
    set status = 'resolved_cloud', resolved_at = now()
    where id = conflict_id;

    return jsonb_build_object(
      'result', 'resolved_cloud',
      'conflictId', conflict_id,
      'entityType', 'planner_item',
      'entityId', current_item.id,
      'revision', current_item.revision,
      'payload', private.planner_item_payload(current_item)
    );
  end if;

  if resolution_mutation_id is null then
    raise exception 'Keeping the local version requires a new mutation ID.' using errcode = '22023';
  end if;

  resolution_result := public.apply_planner_mutation(
    resolution_mutation_id,
    conflict_record.device_id,
    conflict_record.tarumt_profile_id,
    conflict_record.entity_id::uuid,
    conflict_record.operation,
    current_item.revision,
    conflict_record.changed_fields,
    conflict_record.local_payload
  );

  update public.sync_conflicts
  set status = 'resolved_local', resolved_at = now()
  where id = conflict_id;

  return resolution_result || jsonb_build_object('conflictId', conflict_id, 'resolution', 'local');
end;
$$;

revoke all on function public.apply_planner_mutation(uuid, uuid, uuid, uuid, text, bigint, text[], jsonb) from public, anon;
grant execute on function public.apply_planner_mutation(uuid, uuid, uuid, uuid, text, bigint, text[], jsonb) to authenticated;
revoke all on function public.resolve_planner_conflict(uuid, text, uuid) from public, anon;
grant execute on function public.resolve_planner_conflict(uuid, text, uuid) to authenticated;

update public.tendo_cloud_meta
set schema_version = 3, updated_at = now()
where singleton;

commit;
