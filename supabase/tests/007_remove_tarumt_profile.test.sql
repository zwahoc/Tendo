begin;

create extension if not exists pgtap with schema extensions;
select plan(8);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
) values (
  '15000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'remove-owner@example.test', '', now(), now(), now()
), (
  '15000000-0000-4000-8000-000000000002',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'remove-other@example.test', '', now(), now(), now()
);

set local role authenticated;
set local "request.jwt.claim.sub" = '15000000-0000-4000-8000-000000000001';

select is(
  (public.register_tendo_device('35000000-0000-4000-8000-000000000001', 'Owner device', 'macos')->>'generation')::bigint,
  1::bigint,
  'the removal owner has a registered Device'
);

insert into public.tarumt_profiles(id, user_id, student_id, label)
values ('25000000-0000-4000-8000-000000000001', '15000000-0000-4000-8000-000000000001', '25REMOVE', 'Removal Profile');

select is(
  public.apply_workspace_record_mutation(
    '45000000-0000-4000-8000-000000000001',
    '35000000-0000-4000-8000-000000000001',
    '25000000-0000-4000-8000-000000000001',
    'planner_item', 'removal-item', 'create', null,
    array['title'], '{"title":"Remove me"}'::jsonb
  )->>'result',
  'applied',
  'the Profile owns a Cloud Record before removal'
);

select is(
  public.remove_tarumt_profile('25000000-0000-4000-8000-000000000001')->>'removed',
  'true',
  'the owner can remove the Cloud Profile'
);

select is(
  (select count(*)::integer from public.tarumt_profiles where id = '25000000-0000-4000-8000-000000000001'),
  0,
  'the Cloud Profile is deleted'
);

select is(
  (select count(*)::integer from public.workspace_records where entity_id = 'removal-item'),
  0,
  'the Profile Cloud Records cascade with it'
);

select ok(
  not has_function_privilege('anon', 'public.remove_tarumt_profile(uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.remove_tarumt_profile(uuid)', 'EXECUTE'),
  'only authenticated users may invoke Cloud Profile removal'
);

set local "request.jwt.claim.sub" = '15000000-0000-4000-8000-000000000002';

select throws_ok(
  $$ select public.remove_tarumt_profile('25000000-0000-4000-8000-000000000001') $$,
  'P0002',
  'That TARUMT Profile does not exist in this Cloud Workspace.',
  'another Cloud user cannot remove the owner Profile'
);

select is(
  public.get_tendo_cloud_schema_version(),
  16,
  'Profile removal remains available in Cloud schema 16'
);

select * from finish();
rollback;
