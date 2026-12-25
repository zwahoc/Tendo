begin;

update public.sync_conflicts
set status = 'resolved_cloud', resolved_at = now()
where status = 'pending'
  and cardinality(changed_fields) > 0
  and changed_fields <@ array['updatedAt', 'observedAt']::text[];

with duplicate_conflicts as (
  select id, row_number() over (
    partition by user_id, generation, tarumt_profile_id, entity_type, entity_id
    order by created_at desc, id desc
  ) as conflict_rank
  from public.sync_conflicts
  where status = 'pending'
)
update public.sync_conflicts
set status = 'resolved_cloud', resolved_at = now()
where id in (
  select id from duplicate_conflicts where conflict_rank > 1
);

create unique index sync_conflicts_one_pending_record
  on public.sync_conflicts(user_id, generation, tarumt_profile_id, entity_type, entity_id)
  where status = 'pending';

create or replace function public.resolve_metadata_only_workspace_conflicts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  resolved_count integer;
begin
  if current_user_id is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  update public.sync_conflicts
  set status = 'resolved_cloud', resolved_at = now()
  where user_id = current_user_id
    and status = 'pending'
    and cardinality(changed_fields) > 0
    and changed_fields <@ array['updatedAt', 'observedAt']::text[];

  get diagnostics resolved_count = row_count;
  return resolved_count;
end;
$$;

revoke all on function public.resolve_metadata_only_workspace_conflicts() from public, anon;
grant execute on function public.resolve_metadata_only_workspace_conflicts() to authenticated;

update public.tendo_cloud_meta
set schema_version = 9, updated_at = now()
where singleton;

commit;
