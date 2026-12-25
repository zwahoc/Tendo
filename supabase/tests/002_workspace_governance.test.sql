begin;

create extension if not exists pgtap with schema extensions;

select plan(17);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
) values (
  '11000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'workspace-one@example.test', '', now(), now(), now()
), (
  '11000000-0000-4000-8000-000000000002',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'workspace-two@example.test', '', now(), now(), now()
);

set local role authenticated;
set local "request.jwt.claim.sub" = '11000000-0000-4000-8000-000000000001';

select is((public.get_tendo_workspace_state() ->> 'generation')::bigint, 1::bigint, 'the first account receives generation one');
select is(
  (public.register_tendo_device('31000000-0000-4000-8000-000000000001', 'Mac', 'macos') ->> 'generation')::bigint,
  1::bigint,
  'device registration adopts the active generation'
);

insert into public.tarumt_profiles(id, user_id, student_id, label, full_name, preferred_device_id, preferred_device_model)
values ('21000000-0000-4000-8000-000000000001', '11000000-0000-4000-8000-000000000001', '24SHARED', 'Mac profile', 'Test Student', 'TARUMT-DEVICE', 'iPhone');

select is((select full_name from public.tarumt_profiles where id = '21000000-0000-4000-8000-000000000001'), 'Test Student', 'Profile full name is synchronized');
select is((select preferred_device_id from public.tarumt_profiles where id = '21000000-0000-4000-8000-000000000001'), 'TARUMT-DEVICE', 'preferred TARUMT device identity is synchronized');

select is(
  public.apply_workspace_record_mutation(
    '41000000-0000-4000-8000-000000000001',
    '31000000-0000-4000-8000-000000000001',
    '21000000-0000-4000-8000-000000000001',
    'course', 'BMCS2003', 'create', null,
    array['courseCode', 'courseName', 'pinned'],
    '{"courseCode":"BMCS2003","courseName":"Security","pinned":true}'::jsonb
  ) ->> 'result',
  'applied',
  'a generic course record can be created'
);
select is((select revision from public.workspace_records where entity_id = 'BMCS2003'), 1::bigint, 'the generic record starts at revision one');

select is(
  public.apply_workspace_record_mutation(
    '41000000-0000-4000-8000-000000000002',
    '31000000-0000-4000-8000-000000000001',
    '21000000-0000-4000-8000-000000000001',
    'course', 'BMCS2003', 'update', 1,
    array['pinned'], '{"pinned":false}'::jsonb
  ) ->> 'result',
  'applied',
  'a generic field update is applied'
);
select is(
  public.apply_workspace_record_mutation(
    '41000000-0000-4000-8000-000000000003',
    '31000000-0000-4000-8000-000000000001',
    '21000000-0000-4000-8000-000000000001',
    'course', 'BMCS2003', 'update', 1,
    array['courseName'], '{"courseName":"Software Security"}'::jsonb
  ) ->> 'result',
  'applied',
  'a stale non-overlapping field update merges'
);
select is(
  public.apply_workspace_record_mutation(
    '41000000-0000-4000-8000-000000000004',
    '31000000-0000-4000-8000-000000000001',
    '21000000-0000-4000-8000-000000000001',
    'course', 'BMCS2003', 'update', 1,
    array['pinned'], '{"pinned":true}'::jsonb
  ) ->> 'result',
  'conflict',
  'a stale same-field update becomes a conflict'
);
select is((select count(*) from public.sync_conflicts where entity_type = 'course'), 1::bigint, 'the generic conflict is preserved');
select is((select generation from public.sync_changes where entity_type = 'course' order by sequence desc limit 1), 1::bigint, 'change rows carry the workspace generation');

set local "request.jwt.claim.sub" = '11000000-0000-4000-8000-000000000002';
select is((select count(*) from public.workspace_records), 0::bigint, 'RLS hides the first account workspace from the second');
select is((public.register_tendo_device('31000000-0000-4000-8000-000000000002', 'Windows', 'windows') ->> 'generation')::bigint, 1::bigint, 'a second account gets an independent generation');

insert into public.tarumt_profiles(id, user_id, student_id, label)
values ('21000000-0000-4000-8000-000000000002', '11000000-0000-4000-8000-000000000002', '24SHARED', 'Windows profile');
select is((select count(*) from public.tarumt_profiles where student_id = '24SHARED'), 1::bigint, 'the same student ID is independently visible in the second workspace');

reset role;
update public.tendo_workspaces set generation = 2, updated_at = now(), reset_at = now()
where user_id = '11000000-0000-4000-8000-000000000001';
set local role authenticated;
set local "request.jwt.claim.sub" = '11000000-0000-4000-8000-000000000001';

select throws_ok(
  $$select public.apply_workspace_record_mutation(
    '41000000-0000-4000-8000-000000000005',
    '31000000-0000-4000-8000-000000000001',
    '21000000-0000-4000-8000-000000000001',
    'course', 'BMCS2003', 'update', 3,
    array['pinned'], '{"pinned":true}'::jsonb
  )$$,
  '40001',
  'This device belongs to an older Cloud Workspace generation.',
  'an old-generation device cannot upload'
);

reset role;
select is((select generation from public.tendo_workspaces where user_id = '11000000-0000-4000-8000-000000000001'), 2::bigint, 'the first account generation advanced independently');
select is((select generation from public.tendo_workspaces where user_id = '11000000-0000-4000-8000-000000000002'), 1::bigint, 'the second account generation was untouched');

select * from finish();

rollback;
