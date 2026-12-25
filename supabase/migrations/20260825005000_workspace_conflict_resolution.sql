begin;

create or replace function public.resolve_workspace_conflict(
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
  current_record public.workspace_records%rowtype;
  workspace public.tendo_workspaces%rowtype;
  resolution_result jsonb;
  local_changed_fields text[];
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

  select * into workspace
  from public.tendo_workspaces
  where user_id = current_user_id;

  if not found or workspace.generation <> conflict_record.generation then
    raise exception 'That Sync Conflict belongs to an older Cloud Workspace generation.' using errcode = '40001';
  end if;

  select * into current_record
  from public.workspace_records
  where user_id = current_user_id
    and tarumt_profile_id = conflict_record.tarumt_profile_id
    and entity_type = conflict_record.entity_type
    and entity_id = conflict_record.entity_id
    and generation = workspace.generation
  for update;

  if not found then
    raise exception 'The Cloud Record for this Sync Conflict no longer exists.' using errcode = 'P0002';
  end if;

  if resolution = 'cloud' then
    update public.sync_conflicts
    set status = 'resolved_cloud', resolved_at = now()
    where id = conflict_id;

    return jsonb_build_object(
      'result', 'resolved_cloud',
      'conflictId', conflict_id,
      'entityType', conflict_record.entity_type,
      'entityId', conflict_record.entity_id,
      'revision', current_record.revision,
      'payload', private.workspace_record_payload(current_record)
    );
  end if;

  if resolution_mutation_id is null then
    raise exception 'Keeping the local version requires a new mutation ID.' using errcode = '22023';
  end if;
  if current_record.deleted_at is not null then
    raise exception 'The Cloud Record was deleted and cannot accept the local edit.' using errcode = 'P0002';
  end if;

  select changed_fields into local_changed_fields
  from public.sync_mutations
  where mutation_id = conflict_record.mutation_id
    and user_id = current_user_id;

  resolution_result := public.apply_workspace_record_mutation(
    resolution_mutation_id,
    conflict_record.device_id,
    conflict_record.tarumt_profile_id,
    conflict_record.entity_type,
    conflict_record.entity_id,
    conflict_record.operation,
    current_record.revision,
    coalesce(local_changed_fields, conflict_record.changed_fields),
    conflict_record.local_payload
  );

  if resolution_result ->> 'result' <> 'applied' then
    raise exception 'The local version could not be applied to the latest Cloud Record.' using errcode = '40001';
  end if;

  update public.sync_conflicts
  set status = 'resolved_local', resolved_at = now()
  where id = conflict_id;

  return resolution_result || jsonb_build_object('conflictId', conflict_id, 'resolution', 'local');
end;
$$;

revoke all on function public.resolve_workspace_conflict(uuid, text, uuid) from public, anon;
grant execute on function public.resolve_workspace_conflict(uuid, text, uuid) to authenticated;

update public.tendo_cloud_meta
set schema_version = 8, updated_at = now()
where singleton;

commit;
