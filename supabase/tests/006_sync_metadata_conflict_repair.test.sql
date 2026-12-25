begin;

create extension if not exists pgtap with schema extensions;
select plan(8);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
) values (
  '14000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'metadata-owner@example.test', '', now(), now(), now()
), (
  '14000000-0000-4000-8000-000000000002',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'metadata-other@example.test', '', now(), now(), now()
);

set local role authenticated;
set local "request.jwt.claim.sub" = '14000000-0000-4000-8000-000000000001';

select is(
  (public.register_tendo_device('34000000-0000-4000-8000-000000000001', 'Owner device', 'macos')->>'generation')::bigint,
  1::bigint,
  'the metadata cleanup owner has a registered Cloud device'
);

insert into public.tarumt_profiles(id, user_id, student_id, label)
values (
  '24000000-0000-4000-8000-000000000001',
  '14000000-0000-4000-8000-000000000001',
  '25METADATA',
  'Main Profile'
);

do $$
begin
  perform public.register_tendo_device(
    '34000000-0000-4000-8000-000000000002', 'Second device', 'windows'
  );

  perform public.apply_workspace_record_mutation(
    '44000000-0000-4000-8000-000000000001',
    '34000000-0000-4000-8000-000000000001',
    '24000000-0000-4000-8000-000000000001',
    'course', 'BMCS1001', 'create', null,
    array['courseCode', 'updatedAt'],
    '{"courseCode":"BMCS1001","updatedAt":"original"}'::jsonb
  );
  perform public.apply_workspace_record_mutation(
    '44000000-0000-4000-8000-000000000002',
    '34000000-0000-4000-8000-000000000001',
    '24000000-0000-4000-8000-000000000001',
    'course', 'BMCS1001', 'update', 1,
    array['updatedAt'], '{"updatedAt":"cloud"}'::jsonb
  );
  perform public.apply_workspace_record_mutation(
    '44000000-0000-4000-8000-000000000003',
    '34000000-0000-4000-8000-000000000002',
    '24000000-0000-4000-8000-000000000001',
    'course', 'BMCS1001', 'update', 1,
    array['updatedAt'], '{"updatedAt":"local"}'::jsonb
  );

  perform public.apply_workspace_record_mutation(
    '44000000-0000-4000-8000-000000000004',
    '34000000-0000-4000-8000-000000000001',
    '24000000-0000-4000-8000-000000000001',
    'attendance_course_summary', 'BMCS1002', 'create', null,
    array['observedAt', 'updatedAt'],
    '{"observedAt":"original","updatedAt":"original"}'::jsonb
  );
  perform public.apply_workspace_record_mutation(
    '44000000-0000-4000-8000-000000000005',
    '34000000-0000-4000-8000-000000000001',
    '24000000-0000-4000-8000-000000000001',
    'attendance_course_summary', 'BMCS1002', 'update', 1,
    array['observedAt', 'updatedAt'],
    '{"observedAt":"cloud","updatedAt":"cloud"}'::jsonb
  );
  perform public.apply_workspace_record_mutation(
    '44000000-0000-4000-8000-000000000006',
    '34000000-0000-4000-8000-000000000002',
    '24000000-0000-4000-8000-000000000001',
    'attendance_course_summary', 'BMCS1002', 'update', 1,
    array['observedAt', 'updatedAt'],
    '{"observedAt":"local","updatedAt":"local"}'::jsonb
  );

  perform public.apply_workspace_record_mutation(
    '44000000-0000-4000-8000-000000000007',
    '34000000-0000-4000-8000-000000000001',
    '24000000-0000-4000-8000-000000000001',
    'planner_item', 'planner-1', 'create', null,
    array['status', 'updatedAt'],
    '{"status":"planned","updatedAt":"original"}'::jsonb
  );
  perform public.apply_workspace_record_mutation(
    '44000000-0000-4000-8000-000000000008',
    '34000000-0000-4000-8000-000000000001',
    '24000000-0000-4000-8000-000000000001',
    'planner_item', 'planner-1', 'update', 1,
    array['status', 'updatedAt'],
    '{"status":"submitted","updatedAt":"cloud"}'::jsonb
  );
  perform public.apply_workspace_record_mutation(
    '44000000-0000-4000-8000-000000000009',
    '34000000-0000-4000-8000-000000000002',
    '24000000-0000-4000-8000-000000000001',
    'planner_item', 'planner-1', 'update', 1,
    array['status', 'updatedAt'],
    '{"status":"started","updatedAt":"local"}'::jsonb
  );
end;
$$;

select is(
  public.resolve_metadata_only_workspace_conflicts(),
  2,
  'timestamp-only conflicts are resolved without user review'
);

select is(
  (select count(*)::integer from public.sync_conflicts where status = 'pending'),
  1,
  'only the genuine Planner status decision remains pending'
);

select is(
  (select status from public.sync_conflicts where entity_id = 'planner-1'),
  'pending',
  'a semantic field combined with metadata remains reviewable'
);

select is(
  public.resolve_metadata_only_workspace_conflicts(),
  0,
  'running the cleanup again has no effect'
);

select ok(
  to_regclass('public.sync_conflicts_one_pending_record') is not null,
  'Cloud permits only one pending decision for each record'
);

select ok(
  not has_function_privilege('anon', 'public.resolve_metadata_only_workspace_conflicts()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.resolve_metadata_only_workspace_conflicts()', 'EXECUTE'),
  'timestamp cleanup is available only to authenticated users'
);

set local "request.jwt.claim.sub" = '14000000-0000-4000-8000-000000000002';

select is(
  public.resolve_metadata_only_workspace_conflicts(),
  0,
  'one Cloud user cannot clear another user''s conflict decisions'
);

select * from finish();
rollback;
