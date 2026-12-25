begin;

create extension if not exists pgtap with schema extensions;
select plan(9);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
) values (
  '19000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'followup-owner@example.test', '', now(), now(), now()
);

set local role authenticated;
set local "request.jwt.claim.sub" = '19000000-0000-4000-8000-000000000001';

select is(
  (public.register_tendo_device('39000000-0000-4000-8000-000000000001', 'Mac', 'macos')->>'generation')::bigint,
  1::bigint, 'Mac registers for follow-up delivery'
);
select is(
  (public.register_tendo_device('39000000-0000-4000-8000-000000000002', 'Windows', 'windows')->>'generation')::bigint,
  1::bigint, 'Windows registers in the same workspace'
);
insert into public.tarumt_profiles(id, user_id, student_id, label)
values ('29000000-0000-4000-8000-000000000001', '19000000-0000-4000-8000-000000000001', '25FOLLOW', 'Demo Profile');

select is(
  public.apply_workspace_record_mutation(
    '49000000-0000-4000-8000-000000000001',
    '39000000-0000-4000-8000-000000000001',
    '29000000-0000-4000-8000-000000000001',
    'pa_followup', '59000000-0000-4000-8000-000000000001', 'create', null,
    array['id', 'text', 'condition', 'dueAt', 'state'],
    '{"id":"59000000-0000-4000-8000-000000000001","text":"Print exam slip","condition":"time","dueAt":"2026-09-25T12:00:00+08:00","state":"pending"}'::jsonb
  )->>'result',
  'applied', 'a follow-up can sync as a Profile record'
);

select is(
  (public.claim_tendo_pa_followup('29000000-0000-4000-8000-000000000001',
    '39000000-0000-4000-8000-000000000001', '59000000-0000-4000-8000-000000000001')->>'claimed')::boolean,
  true, 'Mac claims the follow-up'
);
select is(
  (public.claim_tendo_pa_followup('29000000-0000-4000-8000-000000000001',
    '39000000-0000-4000-8000-000000000002', '59000000-0000-4000-8000-000000000001')->>'claimed')::boolean,
  false, 'Windows cannot claim the same follow-up at once'
);
select is(
  public.complete_tendo_pa_followup('29000000-0000-4000-8000-000000000001',
    '59000000-0000-4000-8000-000000000001',
    (select claim_token from public.pa_followup_claims where followup_id = '59000000-0000-4000-8000-000000000001')),
  true, 'the winning claim can complete'
);
select is(
  (public.claim_tendo_pa_followup('29000000-0000-4000-8000-000000000001',
    '39000000-0000-4000-8000-000000000002', '59000000-0000-4000-8000-000000000001')->>'claimed')::boolean,
  false, 'a completed follow-up cannot be claimed again'
);
select is(
  (public.claim_tendo_pa_followup('29000000-0000-4000-8000-000000000001',
    '39000000-0000-4000-8000-000000000001', '59000000-0000-4000-8000-000000000002')->>'claimed')::boolean,
  false, 'a follow-up that has not synced cannot be claimed'
);
select is(public.get_tendo_cloud_schema_version(), 16,
  'Cloud schema 16 accepts PA follow-ups');

select * from finish();
rollback;
