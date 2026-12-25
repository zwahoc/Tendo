begin;

create extension if not exists pgtap with schema extensions;
select plan(14);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
) values (
  '13000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'conflict-owner@example.test', '', now(), now(), now()
), (
  '13000000-0000-4000-8000-000000000002',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'conflict-other@example.test', '', now(), now(), now()
);

set local role authenticated;
set local "request.jwt.claim.sub" = '13000000-0000-4000-8000-000000000001';

select is(
  (public.register_tendo_device('33000000-0000-4000-8000-000000000001', 'First replica', 'macos')->>'generation')::bigint,
  1::bigint,
  'the first isolated replica registers in the active generation'
);
select is(
  (public.register_tendo_device('33000000-0000-4000-8000-000000000002', 'Second replica', 'windows')->>'generation')::bigint,
  1::bigint,
  'the second isolated replica shares the active generation'
);

insert into public.tarumt_profiles(id, user_id, student_id, label)
values (
  '23000000-0000-4000-8000-000000000001',
  '13000000-0000-4000-8000-000000000001',
  '25CONFLICT',
  'Main Profile'
);

select is(
  public.apply_workspace_record_mutation(
    '43000000-0000-4000-8000-000000000001',
    '33000000-0000-4000-8000-000000000001',
    '23000000-0000-4000-8000-000000000001',
    'grade_course', 'grade-plan', 'create', null,
    array['courseName', 'targetPercent'],
    '{"courseName":"Security","targetPercent":80}'::jsonb
  )->>'result',
  'applied',
  'generic grade records use the revisioned workspace ledger'
);

select is(
  public.apply_workspace_record_mutation(
    '43000000-0000-4000-8000-000000000002',
    '33000000-0000-4000-8000-000000000001',
    '23000000-0000-4000-8000-000000000001',
    'grade_course', 'grade-plan', 'update', 1,
    array['targetPercent'],
    '{"targetPercent":85}'::jsonb
  )->>'result',
  'applied',
  'the first replica publishes the current Cloud version'
);

select is(
  public.apply_workspace_record_mutation(
    '43000000-0000-4000-8000-000000000003',
    '33000000-0000-4000-8000-000000000002',
    '23000000-0000-4000-8000-000000000001',
    'grade_course', 'grade-plan', 'update', 1,
    array['targetPercent'],
    '{"targetPercent":90}'::jsonb
  )->>'result',
  'conflict',
  'the stale second replica preserves a same-field grade conflict'
);

select is(
  public.resolve_workspace_conflict(
    (select id from public.sync_conflicts where mutation_id = '43000000-0000-4000-8000-000000000003'),
    'cloud',
    null
  )->>'result',
  'resolved_cloud',
  'keeping Cloud resolves a generic grade conflict'
);

select is(
  (select payload->>'targetPercent' from public.workspace_records where entity_id = 'grade-plan'),
  '85',
  'the accepted Cloud value remains unchanged'
);

select is(
  public.apply_workspace_record_mutation(
    '43000000-0000-4000-8000-000000000004',
    '33000000-0000-4000-8000-000000000002',
    '23000000-0000-4000-8000-000000000001',
    'grade_course', 'grade-plan', 'update', 1,
    array['targetPercent', 'courseName'],
    '{"targetPercent":95,"courseName":"Local Security"}'::jsonb
  )->>'result',
  'conflict',
  'a second stale edit preserves overlapping and independent local fields'
);

select is(
  public.resolve_workspace_conflict(
    (select id from public.sync_conflicts where mutation_id = '43000000-0000-4000-8000-000000000004'),
    'local',
    '43000000-0000-4000-8000-000000000005'
  )->>'result',
  'applied',
  'keeping this device reapplies its changes to the latest Cloud revision'
);

select is(
  (select payload from public.workspace_records where entity_id = 'grade-plan'),
  '{"courseName":"Local Security","targetPercent":95}'::jsonb,
  'local resolution preserves every originally changed field'
);

select is(
  public.apply_workspace_record_mutation(
    '43000000-0000-4000-8000-000000000006',
    '33000000-0000-4000-8000-000000000002',
    '23000000-0000-4000-8000-000000000001',
    'grade_course', 'grade-plan', 'delete', 2,
    array['deletedAt'],
    '{"deletedAt":"2026-08-25T00:00:00Z"}'::jsonb
  )->>'result',
  'conflict',
  'deletion against a newer Cloud edit becomes a reviewable conflict'
);

select is(
  public.resolve_workspace_conflict(
    (select id from public.sync_conflicts where mutation_id = '43000000-0000-4000-8000-000000000006'),
    'local',
    '43000000-0000-4000-8000-000000000007'
  )->>'result',
  'applied',
  'keeping the local deletion safely tombstones the latest Cloud record'
);

select ok(
  (select deleted_at is not null from public.workspace_records where entity_id = 'grade-plan'),
  'a chosen local deletion remains durable'
);

select ok(
  not has_function_privilege('anon', 'public.resolve_workspace_conflict(uuid,text,uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.resolve_workspace_conflict(uuid,text,uuid)', 'EXECUTE'),
  'only authenticated users may resolve workspace conflicts'
);

select * from finish();
rollback;
