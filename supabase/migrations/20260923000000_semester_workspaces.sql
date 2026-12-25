begin;

alter table public.workspace_records
  drop constraint workspace_records_entity_type_check,
  add constraint workspace_records_entity_type_check check (entity_type in (
    'semester_state', 'semester_archive',
    'planner_item', 'course', 'planner_attachment', 'grade_course',
    'grade_component', 'grade_settings', 'manual_session', 'result_term_label',
    'class_session', 'attendance_receipt', 'attendance_course_summary',
    'attendance_type_total', 'attendance_detail_record', 'official_result_term',
    'official_result_course', 'exam_timetable_record'
  ));

alter table public.sync_mutations
  drop constraint sync_mutations_entity_type_check,
  add constraint sync_mutations_entity_type_check check (entity_type in (
    'semester_state', 'semester_archive',
    'planner_item', 'course', 'planner_attachment', 'grade_course',
    'grade_component', 'grade_settings', 'manual_session', 'result_term_label',
    'class_session', 'attendance_receipt', 'attendance_course_summary',
    'attendance_type_total', 'attendance_detail_record', 'official_result_term',
    'official_result_course', 'exam_timetable_record'
  ));

alter table public.sync_changes
  drop constraint sync_changes_entity_type_check,
  add constraint sync_changes_entity_type_check check (entity_type in (
    'semester_state', 'semester_archive',
    'planner_item', 'course', 'planner_attachment', 'grade_course',
    'grade_component', 'grade_settings', 'manual_session', 'result_term_label',
    'class_session', 'attendance_receipt', 'attendance_course_summary',
    'attendance_type_total', 'attendance_detail_record', 'official_result_term',
    'official_result_course', 'exam_timetable_record'
  ));

-- Existing records belong to the first Semester Workspace for their Profile.
-- Its ID is derived from the student ID by the same rule used in SQLite.
update public.workspace_records record
set payload = jsonb_set(record.payload, '{semesterId}', to_jsonb(md5(profile.student_id || '|tendo-first-semester')), true)
from public.tarumt_profiles profile
where record.user_id = profile.user_id
  and record.tarumt_profile_id = profile.id
  and record.deleted_at is null
  and record.entity_type in (
    'planner_item', 'course', 'planner_attachment', 'grade_course',
    'grade_component', 'grade_settings', 'manual_session', 'class_session',
    'attendance_receipt', 'attendance_course_summary', 'attendance_type_total',
    'attendance_detail_record', 'official_result_term', 'exam_timetable_record'
  )
  and not record.payload ? 'semesterId';

create or replace function private.guard_semester_record()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  active_id text;
  record_semester_id text;
  previous_closed text[];
  incoming_closed text[];
begin
  if new.entity_type = 'semester_state' and tg_op = 'UPDATE' then
    select coalesce(array_agg(semester ->> 'id'), '{}') into previous_closed
    from jsonb_array_elements(coalesce(old.payload -> 'semesters', '[]'::jsonb)) semester
    where semester ->> 'status' = 'closed';
    select coalesce(array_agg(semester ->> 'id'), '{}') into incoming_closed
    from jsonb_array_elements(coalesce(new.payload -> 'semesters', '[]'::jsonb)) semester
    where semester ->> 'status' = 'closed';
    if not previous_closed <@ incoming_closed then
      raise exception 'A closed semester cannot be reopened by an older device.' using errcode = '40001';
    end if;
    if old.payload ->> 'activeSemesterId' is distinct from new.payload ->> 'activeSemesterId'
       and not (old.payload ->> 'activeSemesterId' = any(incoming_closed)) then
      raise exception 'The previous active semester must be closed before switching.' using errcode = '40001';
    end if;
  end if;

  if new.entity_type not in (
    'planner_item', 'course', 'planner_attachment', 'grade_course',
    'grade_component', 'grade_settings', 'manual_session', 'class_session',
    'attendance_receipt', 'attendance_course_summary', 'attendance_type_total',
    'attendance_detail_record', 'official_result_term', 'exam_timetable_record'
  ) then
    return new;
  end if;

  select state.payload ->> 'activeSemesterId' into active_id
  from public.workspace_records state
  where state.user_id = new.user_id
    and state.tarumt_profile_id = new.tarumt_profile_id
    and state.entity_type = 'semester_state'
    and state.entity_id = 'state'
    and state.deleted_at is null;

  record_semester_id := new.payload ->> 'semesterId';
  if record_semester_id is null and tg_op = 'UPDATE' then
    record_semester_id := old.payload ->> 'semesterId';
  end if;
  if active_id is not null and record_semester_id is distinct from active_id then
    raise exception 'This record belongs to a closed semester. Sync the latest Semester Workspace before uploading.' using errcode = '40001';
  end if;
  return new;
end;
$$;

create trigger guard_semester_record_before_write
before insert or update on public.workspace_records
for each row execute function private.guard_semester_record();

update public.tendo_cloud_meta
set schema_version = 11, updated_at = now()
where singleton;

commit;
