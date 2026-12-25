begin;

create extension if not exists pgtap with schema extensions;
select plan(6);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
) values (
  '16000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'semester-owner@example.test', '', now(), now(), now()
);

set local role authenticated;
set local "request.jwt.claim.sub" = '16000000-0000-4000-8000-000000000001';

select is(
  (public.register_tendo_device('36000000-0000-4000-8000-000000000001', 'Semester test device', 'macos')->>'generation')::bigint,
  1::bigint,
  'the semester test has an authorized Device'
);

insert into public.tarumt_profiles(id, user_id, student_id, label)
values ('26000000-0000-4000-8000-000000000001', '16000000-0000-4000-8000-000000000001', '25SEMESTER', 'Demo Profile');

select is(
  public.apply_workspace_record_mutation(
    '46000000-0000-4000-8000-000000000001',
    '36000000-0000-4000-8000-000000000001',
    '26000000-0000-4000-8000-000000000001',
    'semester_state', 'state', 'create', null,
    array['activeSemesterId', 'semesters'],
    '{"activeSemesterId":"initial","semesters":[{"id":"initial","status":"current"}]}'::jsonb
  )->>'result',
  'applied',
  'the Profile creates its current Semester Workspace'
);

select is(
  public.apply_workspace_record_mutation(
    '46000000-0000-4000-8000-000000000002',
    '36000000-0000-4000-8000-000000000001',
    '26000000-0000-4000-8000-000000000001',
    'course', 'CURRENT1001', 'create', null,
    array['courseCode', 'semesterId'],
    '{"courseCode":"CURRENT1001","semesterId":"initial"}'::jsonb
  )->>'result',
  'applied',
  'a course may be uploaded to the current semester'
);

select is(
  public.apply_workspace_record_mutation(
    '46000000-0000-4000-8000-000000000003',
    '36000000-0000-4000-8000-000000000001',
    '26000000-0000-4000-8000-000000000001',
    'semester_state', 'state', 'update', 1,
    array['activeSemesterId', 'semesters'],
    '{"activeSemesterId":"next","semesters":[{"id":"initial","status":"closed"},{"id":"next","status":"current"}]}'::jsonb
  )->>'result',
  'applied',
  'closing a semester advances the active boundary'
);

select throws_ok(
  $$ select public.apply_workspace_record_mutation(
    '46000000-0000-4000-8000-000000000004',
    '36000000-0000-4000-8000-000000000001',
    '26000000-0000-4000-8000-000000000001',
    'course', 'STALE1002', 'create', null,
    array['courseCode', 'semesterId'],
    '{"courseCode":"STALE1002","semesterId":"initial"}'::jsonb
  ) $$,
  '40001',
  'This record belongs to a closed semester. Sync the latest Semester Workspace before uploading.',
  'an older Device cannot upload a stale course after closure'
);

select throws_ok(
  $$ select public.apply_workspace_record_mutation(
    '46000000-0000-4000-8000-000000000005',
    '36000000-0000-4000-8000-000000000001',
    '26000000-0000-4000-8000-000000000001',
    'semester_state', 'state', 'update', 2,
    array['activeSemesterId', 'semesters'],
    '{"activeSemesterId":"initial","semesters":[{"id":"initial","status":"current"}]}'::jsonb
  ) $$,
  '40001',
  'A closed semester cannot be reopened by an older device.',
  'an older Device cannot reverse a closed semester'
);

select * from finish();
rollback;
