begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('12000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','replace@example.test','',now(),now(),now());
set local role authenticated;
set local "request.jwt.claim.sub" = '12000000-0000-4000-8000-000000000001';

select is((public.register_tendo_device('32000000-0000-4000-8000-000000000001','Replacement Mac','macos')->>'generation')::bigint,1::bigint,'replacement device starts in generation one');
insert into public.tarumt_profiles(id,user_id,student_id,label) values ('22000000-0000-4000-8000-000000000001','12000000-0000-4000-8000-000000000001','OLD','Old');
select is(public.apply_workspace_record_mutation('42000000-0000-4000-8000-000000000001','32000000-0000-4000-8000-000000000001','22000000-0000-4000-8000-000000000001','course','OLD1001','create',null,array['courseCode'],'{"courseCode":"OLD1001"}'::jsonb)->>'result','applied','old workspace contains a record');

select is((public.begin_workspace_replacement('62000000-0000-4000-8000-000000000001','32000000-0000-4000-8000-000000000001',1,1)->>'targetGeneration')::bigint,2::bigint,'replacement stages the next generation');
select lives_ok($$select public.stage_workspace_profile('62000000-0000-4000-8000-000000000001','22000000-0000-4000-8000-000000000002','NEW','New Profile','New Student','DEVICE','iPhone')$$,'a Profile can be staged');
select lives_ok($$select public.stage_workspace_record('62000000-0000-4000-8000-000000000001','22000000-0000-4000-8000-000000000002','course','NEW1001','{"courseCode":"NEW1001"}'::jsonb)$$,'a record can be staged');
select is((public.promote_workspace_replacement('62000000-0000-4000-8000-000000000001')->>'generation')::bigint,2::bigint,'complete staging promotes atomically');
select is((select count(*) from public.workspace_records where entity_id='OLD1001'),0::bigint,'old generation records are removed');
select is((select count(*) from public.workspace_records where entity_id='NEW1001' and generation=2),1::bigint,'staged records become active');
select is((select generation from public.tendo_devices where id='32000000-0000-4000-8000-000000000001'),2::bigint,'replacement device advances with the workspace');
select is((public.erase_tendo_workspace('32000000-0000-4000-8000-000000000001')->>'generation')::bigint,3::bigint,'workspace erasure advances the generation again');

select * from finish();
rollback;
