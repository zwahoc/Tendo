begin;

create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
) values (
  '17000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'pa-owner@example.test', '', now(), now(), now()
), (
  '17000000-0000-4000-8000-000000000002',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'other@example.test', '', now(), now(), now()
);

set local role authenticated;
set local "request.jwt.claim.sub" = '17000000-0000-4000-8000-000000000001';

select is(
  (public.register_tendo_device('37000000-0000-4000-8000-000000000001', 'PA test Mac', 'macos')->>'generation')::bigint,
  1::bigint,
  'the PA workspace has an authorized Device'
);

insert into public.tarumt_profiles(id, user_id, student_id, label)
values ('27000000-0000-4000-8000-000000000001', '17000000-0000-4000-8000-000000000001', '25PA', 'Demo Profile');

select is(
  public.apply_workspace_record_mutation(
    '47000000-0000-4000-8000-000000000001',
    '37000000-0000-4000-8000-000000000001',
    '27000000-0000-4000-8000-000000000001',
    'pa_memory', 'memory-1', 'create', null,
    array['text', 'sourceChatId'],
    '{"text":"Keep Friday free","sourceChatId":"local-chat-1"}'::jsonb
  )->>'result',
  'applied',
  'Profile memory can synchronize independently of its local chat'
);

select is(
  public.apply_workspace_record_mutation(
    '47000000-0000-4000-8000-000000000002',
    '37000000-0000-4000-8000-000000000001',
    '27000000-0000-4000-8000-000000000001',
    'pa_calendar_event', 'event-hash', 'create', null,
    array['calendarId', 'id', 'summary', 'startsAt', 'endsAt'],
    '{"calendarId":"personal","id":"event-1","summary":"Study","startsAt":"2026-09-24T10:00:00+08:00","endsAt":"2026-09-24T11:00:00+08:00"}'::jsonb
  )->>'result',
  'applied',
  'selected Calendar event details can synchronize without OAuth tokens'
);

select is(
  public.apply_workspace_record_mutation(
    '47000000-0000-4000-8000-000000000003',
    '37000000-0000-4000-8000-000000000001',
    '27000000-0000-4000-8000-000000000001',
    'pa_brief', '2026-09-24', 'create', null,
    array['date', 'text', 'modelId', 'generatedAt', 'readAt'],
    '{"date":"2026-09-24","text":"Today has one exam.","modelId":"gemini-3.5-flash-lite","generatedAt":"2026-09-24T00:00:00Z","readAt":null}'::jsonb
  )->>'result',
  'applied',
  'PA inbox briefs and read state can synchronize'
);

select is(
  public.apply_workspace_record_mutation(
    '47000000-0000-4000-8000-000000000004',
    '37000000-0000-4000-8000-000000000001',
    '27000000-0000-4000-8000-000000000001',
    'pa_calendar_time_decision', 'event-decision-hash', 'create', null,
    array['calendarId', 'eventId', 'fingerprint', 'decision', 'updatedAt'],
    '{"calendarId":"personal","eventId":"reminder-1","fingerprint":"event-fingerprint","decision":"reminder","updatedAt":"2026-09-24T00:00:00Z"}'::jsonb
  )->>'result',
  'applied',
  'a user answer about whether an event blocks time can synchronize'
);

set local "request.jwt.claim.sub" = '17000000-0000-4000-8000-000000000002';
select is((select count(*) from public.workspace_records where entity_type like 'pa_%'), 0::bigint,
  'RLS hides PA records from another Cloud account');

set local "request.jwt.claim.sub" = '17000000-0000-4000-8000-000000000001';
select is(public.get_tendo_cloud_schema_version(), 16,
  'PA workspace types remain available in Cloud schema 16');

select * from finish();
rollback;
