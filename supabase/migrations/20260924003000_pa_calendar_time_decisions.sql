begin;

alter table public.workspace_records
  drop constraint workspace_records_entity_type_check,
  add constraint workspace_records_entity_type_check check (entity_type in (
    'semester_state', 'semester_archive', 'planner_item', 'course', 'planner_attachment',
    'grade_course', 'grade_component', 'grade_settings', 'manual_session',
    'result_term_label', 'class_session', 'attendance_receipt',
    'attendance_course_summary', 'attendance_type_total', 'attendance_detail_record',
    'official_result_term', 'official_result_course', 'exam_timetable_record',
    'pa_memory', 'pa_activity', 'pa_catchup_position', 'pa_preferences', 'pa_brief',
    'pa_calendar_selection', 'pa_calendar_event', 'pa_calendar_time_decision'
  ));

alter table public.sync_mutations
  drop constraint sync_mutations_entity_type_check,
  add constraint sync_mutations_entity_type_check check (entity_type in (
    'semester_state', 'semester_archive', 'planner_item', 'course', 'planner_attachment',
    'grade_course', 'grade_component', 'grade_settings', 'manual_session',
    'result_term_label', 'class_session', 'attendance_receipt',
    'attendance_course_summary', 'attendance_type_total', 'attendance_detail_record',
    'official_result_term', 'official_result_course', 'exam_timetable_record',
    'pa_memory', 'pa_activity', 'pa_catchup_position', 'pa_preferences', 'pa_brief',
    'pa_calendar_selection', 'pa_calendar_event', 'pa_calendar_time_decision'
  ));

alter table public.sync_changes
  drop constraint sync_changes_entity_type_check,
  add constraint sync_changes_entity_type_check check (entity_type in (
    'semester_state', 'semester_archive', 'planner_item', 'course', 'planner_attachment',
    'grade_course', 'grade_component', 'grade_settings', 'manual_session',
    'result_term_label', 'class_session', 'attendance_receipt',
    'attendance_course_summary', 'attendance_type_total', 'attendance_detail_record',
    'official_result_term', 'official_result_course', 'exam_timetable_record',
    'pa_memory', 'pa_activity', 'pa_catchup_position', 'pa_preferences', 'pa_brief',
    'pa_calendar_selection', 'pa_calendar_event', 'pa_calendar_time_decision'
  ));

update public.tendo_cloud_meta set schema_version = 15, updated_at = now() where singleton;

commit;
