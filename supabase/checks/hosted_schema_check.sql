do $$
declare
  actual_schema_version integer;
  actual_table_count integer;
  rls_missing_count integer;
  residual_test_rows integer;
begin
  select schema_version into actual_schema_version
  from public.tendo_cloud_meta
  where singleton;
  if actual_schema_version <> 16 then
    raise exception 'Expected Tendo Cloud schema 16, found %.', actual_schema_version;
  end if;

  select count(*) into actual_table_count
  from pg_catalog.pg_class relation
  join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
  where namespace.nspname = 'public'
    and relation.relkind = 'r'
    and relation.relname = any(array[
      'tendo_cloud_meta', 'tendo_devices', 'tarumt_profiles', 'planner_items',
      'sync_mutations', 'sync_changes', 'sync_conflicts', 'courses',
      'planner_attachments', 'grade_courses', 'grade_components', 'grade_settings',
      'manual_sessions', 'result_term_labels', 'class_sessions',
      'attendance_receipts', 'attendance_course_summaries',
      'attendance_type_totals', 'attendance_detail_records',
      'official_result_terms', 'official_result_courses', 'exam_timetable_records',
      'tendo_workspaces', 'workspace_records', 'workspace_replacements',
      'workspace_replacement_profiles', 'workspace_replacement_records',
      'pa_brief_claims', 'pa_followup_claims'
    ]);
  if actual_table_count <> 29 then
    raise exception 'Expected 29 Tendo Cloud tables, found %.', actual_table_count;
  end if;

  select count(*) into rls_missing_count
  from pg_catalog.pg_class relation
  join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
  where namespace.nspname = 'public'
    and relation.relkind = 'r'
    and relation.relname = any(array[
      'tendo_cloud_meta', 'tendo_devices', 'tarumt_profiles', 'planner_items',
      'sync_mutations', 'sync_changes', 'sync_conflicts', 'courses',
      'planner_attachments', 'grade_courses', 'grade_components', 'grade_settings',
      'manual_sessions', 'result_term_labels', 'class_sessions',
      'attendance_receipts', 'attendance_course_summaries',
      'attendance_type_totals', 'attendance_detail_records',
      'official_result_terms', 'official_result_courses', 'exam_timetable_records',
      'tendo_workspaces', 'workspace_records', 'workspace_replacements',
      'workspace_replacement_profiles', 'workspace_replacement_records',
      'pa_brief_claims', 'pa_followup_claims'
    ])
    and not relation.relrowsecurity;
  if rls_missing_count <> 0 then
    raise exception '% Tendo Cloud tables do not have RLS enabled.', rls_missing_count;
  end if;

  if to_regprocedure('public.get_tendo_cloud_schema_version()') is null
    or to_regprocedure('public.apply_planner_mutation(uuid,uuid,uuid,uuid,text,bigint,text[],jsonb)') is null
    or to_regprocedure('public.resolve_planner_conflict(uuid,text,uuid)') is null
    or to_regprocedure('public.get_tendo_workspace_state()') is null
    or to_regprocedure('public.register_tendo_device(uuid,text,text)') is null
    or to_regprocedure('public.apply_workspace_record_mutation(uuid,uuid,uuid,text,text,text,bigint,text[],jsonb)') is null
    or to_regprocedure('public.resolve_workspace_conflict(uuid,text,uuid)') is null
    or to_regprocedure('public.resolve_metadata_only_workspace_conflicts()') is null
    or to_regprocedure('public.remove_tarumt_profile(uuid)') is null
    or to_regprocedure('public.begin_workspace_replacement(uuid,uuid,integer,integer)') is null
    or to_regprocedure('public.promote_workspace_replacement(uuid)') is null
    or to_regprocedure('public.erase_tendo_workspace(uuid)') is null
    or to_regprocedure('public.claim_tendo_pa_brief(uuid,uuid,date)') is null
    or to_regprocedure('public.complete_tendo_pa_brief(uuid,date,uuid)') is null
    or to_regprocedure('public.release_tendo_pa_brief(uuid,date,uuid)') is null
    or to_regprocedure('public.claim_tendo_pa_followup(uuid,uuid,uuid)') is null
    or to_regprocedure('public.complete_tendo_pa_followup(uuid,uuid,uuid)') is null
    or to_regprocedure('public.release_tendo_pa_followup(uuid,uuid,uuid)') is null then
    raise exception 'One or more required Tendo Cloud functions are missing.';
  end if;

  if has_function_privilege('anon', 'public.apply_planner_mutation(uuid,uuid,uuid,uuid,text,bigint,text[],jsonb)', 'EXECUTE')
    or has_function_privilege('anon', 'public.resolve_planner_conflict(uuid,text,uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.apply_workspace_record_mutation(uuid,uuid,uuid,text,text,text,bigint,text[],jsonb)', 'EXECUTE')
    or has_function_privilege('anon', 'public.resolve_workspace_conflict(uuid,text,uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.resolve_metadata_only_workspace_conflicts()', 'EXECUTE')
    or has_function_privilege('anon', 'public.remove_tarumt_profile(uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.begin_workspace_replacement(uuid,uuid,integer,integer)', 'EXECUTE')
    or has_function_privilege('anon', 'public.promote_workspace_replacement(uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.erase_tendo_workspace(uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.claim_tendo_pa_brief(uuid,uuid,date)', 'EXECUTE')
    or has_function_privilege('anon', 'public.complete_tendo_pa_brief(uuid,date,uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.release_tendo_pa_brief(uuid,date,uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.claim_tendo_pa_followup(uuid,uuid,uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.complete_tendo_pa_followup(uuid,uuid,uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.release_tendo_pa_followup(uuid,uuid,uuid)', 'EXECUTE') then
    raise exception 'Anonymous requests can execute a protected Tendo Cloud mutation function.';
  end if;

  if not has_function_privilege('authenticated', 'public.apply_planner_mutation(uuid,uuid,uuid,uuid,text,bigint,text[],jsonb)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.resolve_planner_conflict(uuid,text,uuid)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.apply_workspace_record_mutation(uuid,uuid,uuid,text,text,text,bigint,text[],jsonb)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.resolve_workspace_conflict(uuid,text,uuid)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.resolve_metadata_only_workspace_conflicts()', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.remove_tarumt_profile(uuid)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.claim_tendo_pa_brief(uuid,uuid,date)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.complete_tendo_pa_brief(uuid,date,uuid)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.release_tendo_pa_brief(uuid,date,uuid)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.claim_tendo_pa_followup(uuid,uuid,uuid)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.complete_tendo_pa_followup(uuid,uuid,uuid)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.release_tendo_pa_followup(uuid,uuid,uuid)', 'EXECUTE') then
    raise exception 'Authenticated requests cannot execute a required Tendo Cloud mutation function.';
  end if;

  select
    (select count(*) from public.planner_items where user_id in ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000002'))
    + (select count(*) from public.sync_mutations where user_id in ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000002'))
    + (select count(*) from public.sync_changes where user_id in ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000002'))
    + (select count(*) from public.sync_conflicts where user_id in ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000002'))
    + (select count(*) from public.workspace_records where user_id in ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000002'))
  into residual_test_rows;
  if residual_test_rows <> 0 then
    raise exception 'Hosted verification left % test rows behind.', residual_test_rows;
  end if;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sync_changes') then
    raise exception 'sync_changes is not published to Supabase Realtime.';
  end if;
end;
$$;

select 16 as schema_version, 29 as protected_table_count, 'ready' as status;
