begin;

alter table public.workspace_records
  drop constraint workspace_records_entity_type_check,
  add constraint workspace_records_entity_type_check check (entity_type in (
    'semester_state', 'semester_archive', 'planner_item', 'course', 'planner_attachment',
    'grade_course', 'grade_component', 'grade_settings', 'manual_session',
    'result_term_label', 'class_session', 'attendance_receipt',
    'attendance_course_summary', 'attendance_type_total', 'attendance_detail_record',
    'official_result_term', 'official_result_course', 'exam_timetable_record',
    'pa_memory', 'pa_activity', 'pa_catchup_position', 'pa_preferences',
    'pa_calendar_selection', 'pa_calendar_event'
  ));

alter table public.sync_mutations
  drop constraint sync_mutations_entity_type_check,
  add constraint sync_mutations_entity_type_check check (entity_type in (
    'semester_state', 'semester_archive', 'planner_item', 'course', 'planner_attachment',
    'grade_course', 'grade_component', 'grade_settings', 'manual_session',
    'result_term_label', 'class_session', 'attendance_receipt',
    'attendance_course_summary', 'attendance_type_total', 'attendance_detail_record',
    'official_result_term', 'official_result_course', 'exam_timetable_record',
    'pa_memory', 'pa_activity', 'pa_catchup_position', 'pa_preferences',
    'pa_calendar_selection', 'pa_calendar_event'
  ));

alter table public.sync_changes
  drop constraint sync_changes_entity_type_check,
  add constraint sync_changes_entity_type_check check (entity_type in (
    'semester_state', 'semester_archive', 'planner_item', 'course', 'planner_attachment',
    'grade_course', 'grade_component', 'grade_settings', 'manual_session',
    'result_term_label', 'class_session', 'attendance_receipt',
    'attendance_course_summary', 'attendance_type_total', 'attendance_detail_record',
    'official_result_term', 'official_result_course', 'exam_timetable_record',
    'pa_memory', 'pa_activity', 'pa_catchup_position', 'pa_preferences',
    'pa_calendar_selection', 'pa_calendar_event'
  ));

create table public.pa_brief_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  generation bigint not null,
  brief_date date not null,
  claim_token uuid not null,
  claimed_by_device_id uuid not null,
  status text not null check (status in ('claimed', 'complete')),
  expires_at timestamptz not null,
  claimed_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key(user_id, tarumt_profile_id, generation, brief_date),
  foreign key(tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade,
  foreign key(claimed_by_device_id, user_id) references public.tendo_devices(id, user_id) on delete cascade
);

alter table public.pa_brief_claims enable row level security;
revoke all on public.pa_brief_claims from anon, authenticated;
grant select on public.pa_brief_claims to authenticated;
create policy pa_brief_claims_select_own on public.pa_brief_claims
  for select to authenticated using ((select auth.uid()) = user_id);

create or replace function public.claim_tendo_pa_brief(profile_id uuid, device_id uuid, target_date date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  active_generation bigint;
  new_token uuid := pg_catalog.gen_random_uuid();
  claimed uuid;
begin
  if current_user_id is null then raise exception 'Sign in to Tendo Cloud first.' using errcode = '28000'; end if;
  select generation into active_generation from public.tendo_workspaces where user_id = current_user_id;
  if active_generation is null or not exists (
    select 1 from public.tarumt_profiles where id = profile_id and user_id = current_user_id
  ) or not exists (
    select 1 from public.tendo_devices where id = device_id and user_id = current_user_id and generation = active_generation
  ) then raise exception 'This Profile or Device is not available in the current Cloud Workspace.' using errcode = '42501'; end if;
  insert into public.pa_brief_claims(user_id, tarumt_profile_id, generation, brief_date,
    claim_token, claimed_by_device_id, status, expires_at)
  values (current_user_id, profile_id, active_generation, target_date,
    new_token, device_id, 'claimed', now() + interval '5 minutes')
  on conflict (user_id, tarumt_profile_id, generation, brief_date) do update
    set claim_token = excluded.claim_token, claimed_by_device_id = excluded.claimed_by_device_id,
      status = 'claimed', expires_at = excluded.expires_at, claimed_at = now()
    where public.pa_brief_claims.status = 'claimed' and public.pa_brief_claims.expires_at < now()
  returning claim_token into claimed;
  return jsonb_build_object('claimed', coalesce(claimed = new_token, false), 'claimToken', claimed);
end;
$$;

create or replace function public.complete_tendo_pa_brief(profile_id uuid, target_date date, token uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  completed_count integer;
begin
  if current_user_id is null then raise exception 'Sign in to Tendo Cloud first.' using errcode = '28000'; end if;
  update public.pa_brief_claims
    set status = 'complete', completed_at = now()
  where user_id = current_user_id and tarumt_profile_id = profile_id
    and generation = (select generation from public.tendo_workspaces where user_id = current_user_id)
    and brief_date = target_date and claim_token = token and status = 'claimed';
  get diagnostics completed_count = row_count;
  return completed_count = 1;
end;
$$;

create or replace function public.release_tendo_pa_brief(profile_id uuid, target_date date, token uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  removed_count integer;
begin
  if current_user_id is null then raise exception 'Sign in to Tendo Cloud first.' using errcode = '28000'; end if;
  delete from public.pa_brief_claims
  where user_id = current_user_id and tarumt_profile_id = profile_id
    and generation = (select generation from public.tendo_workspaces where user_id = current_user_id)
    and brief_date = target_date and claim_token = token and status = 'claimed';
  get diagnostics removed_count = row_count;
  return removed_count = 1;
end;
$$;

revoke all on function public.claim_tendo_pa_brief(uuid, uuid, date) from public, anon;
revoke all on function public.complete_tendo_pa_brief(uuid, date, uuid) from public, anon;
revoke all on function public.release_tendo_pa_brief(uuid, date, uuid) from public, anon;
grant execute on function public.claim_tendo_pa_brief(uuid, uuid, date) to authenticated;
grant execute on function public.complete_tendo_pa_brief(uuid, date, uuid) to authenticated;
grant execute on function public.release_tendo_pa_brief(uuid, date, uuid) to authenticated;

update public.tendo_cloud_meta set schema_version = 13, updated_at = now() where singleton;

commit;
