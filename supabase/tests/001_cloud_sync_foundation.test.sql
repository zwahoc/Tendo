begin;

create extension if not exists pgtap with schema extensions;

select plan(18);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
) values (
  '10000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated',
  'sync-owner@example.test',
  '',
  now(),
  now(),
  now()
), (
  '10000000-0000-4000-8000-000000000002',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated',
  'other-user@example.test',
  '',
  now(),
  now(),
  now()
);

set local role authenticated;
set local "request.jwt.claim.sub" = '10000000-0000-4000-8000-000000000001';

select lives_ok(
  $$insert into public.tendo_devices(id, user_id, label, platform)
    values (
      '30000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000001',
      'MacBook Air',
      'macos'
    )$$,
  'a user can register their own device'
);

select lives_ok(
  $$insert into public.tarumt_profiles(id, user_id, student_id, label)
    values (
      '20000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000001',
      '24TEST',
      'Main'
    )$$,
  'a user can create their own TARUMT profile'
);

select throws_ok(
  $$insert into public.tendo_devices(id, user_id, label, platform)
    values (
      '30000000-0000-4000-8000-000000000002',
      '10000000-0000-4000-8000-000000000002',
      'Other device',
      'windows'
    )$$,
  '42501',
  null,
  'RLS rejects a device owned by another user'
);

select is(
  public.apply_planner_mutation(
    '40000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    '50000000-0000-4000-8000-000000000001',
    'create',
    null,
    array['type', 'title', 'courseCode', 'dueDate', 'dueTime', 'priority', 'status', 'notes', 'link', 'submissionUrl', 'pinnedAt'],
    '{"type":"assignment","title":"Architecture report","courseCode":"BACS2063","dueDate":"2026-08-30","dueTime":"23:59","priority":"high","status":"planned","notes":"Draft","link":null,"submissionUrl":null,"pinnedAt":null,"createdAt":"2026-08-23T00:00:00Z"}'::jsonb
  ) ->> 'result',
  'applied',
  'a Planner create mutation is applied'
);

select is((select revision from public.planner_items where id = '50000000-0000-4000-8000-000000000001'), 1::bigint, 'the new item starts at revision one');

select is(
  public.apply_planner_mutation(
    '40000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    '50000000-0000-4000-8000-000000000001',
    'update',
    1,
    array['status'],
    '{"status":"started"}'::jsonb
  ) ->> 'result',
  'applied',
  'a status update is applied'
);

select is(
  public.apply_planner_mutation(
    '40000000-0000-4000-8000-000000000003',
    '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    '50000000-0000-4000-8000-000000000001',
    'update',
    1,
    array['notes'],
    '{"notes":"Merged from an older revision"}'::jsonb
  ) ->> 'result',
  'applied',
  'a stale update merges when its fields do not overlap'
);

select is((select revision from public.planner_items where id = '50000000-0000-4000-8000-000000000001'), 3::bigint, 'merged updates advance the revision');

select is(
  public.apply_planner_mutation(
    '40000000-0000-4000-8000-000000000004',
    '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    '50000000-0000-4000-8000-000000000001',
    'update',
    1,
    array['status'],
    '{"status":"submitted"}'::jsonb
  ) ->> 'result',
  'conflict',
  'a stale same-field update becomes a conflict'
);

select is((select count(*) from public.sync_conflicts where status = 'pending'), 1::bigint, 'the conflict preserves both versions');

select is(
  public.apply_planner_mutation(
    '40000000-0000-4000-8000-000000000004',
    '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    '50000000-0000-4000-8000-000000000001',
    'update',
    1,
    array['status'],
    '{"status":"submitted"}'::jsonb
  ) ->> 'result',
  'conflict',
  'retrying a mutation returns its recorded result'
);

select is((select count(*) from public.sync_mutations), 4::bigint, 'mutation IDs deduplicate retries');
select is((select count(*) from public.sync_changes), 3::bigint, 'only applied mutations create change-log rows');
select is((select notes from public.planner_items where id = '50000000-0000-4000-8000-000000000001'), 'Merged from an older revision', 'the non-overlapping patch reached the Cloud Record');
select is((select status from public.planner_items where id = '50000000-0000-4000-8000-000000000001'), 'started', 'the conflicting status did not overwrite the Cloud Record');

select is(
  public.resolve_planner_conflict(
    (select id from public.sync_conflicts where status = 'pending'),
    'local',
    '40000000-0000-4000-8000-000000000005'
  ) ->> 'result',
  'applied',
  'the user can keep the local conflicting value'
);

select is((select status from public.planner_items where id = '50000000-0000-4000-8000-000000000001'), 'submitted', 'local conflict resolution creates the next Cloud Record revision');
select is((select status from public.sync_conflicts limit 1), 'resolved_local', 'the conflict is marked resolved');

select * from finish();

rollback;
