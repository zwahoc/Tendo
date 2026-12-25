begin;

create extension if not exists pgtap with schema extensions;
select plan(8);

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at
) values (
  '18000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'brief-owner@example.test', '', now(), now(), now()
);

set local role authenticated;
set local "request.jwt.claim.sub" = '18000000-0000-4000-8000-000000000001';

select is(
  (public.register_tendo_device('38000000-0000-4000-8000-000000000001', 'Mac', 'macos')->>'generation')::bigint,
  1::bigint,
  'Mac registers in the current generation'
);
select is(
  (public.register_tendo_device('38000000-0000-4000-8000-000000000002', 'Windows', 'windows')->>'generation')::bigint,
  1::bigint,
  'Windows registers in the same Cloud Workspace'
);
insert into public.tarumt_profiles(id, user_id, student_id, label)
values ('28000000-0000-4000-8000-000000000001', '18000000-0000-4000-8000-000000000001', '25BRIEF', 'Demo Profile');

select is(
  (public.claim_tendo_pa_brief('28000000-0000-4000-8000-000000000001', '38000000-0000-4000-8000-000000000001', '2026-09-24')->>'claimed')::boolean,
  true,
  'the first Device claims the daily brief'
);
select is(
  (public.claim_tendo_pa_brief('28000000-0000-4000-8000-000000000001', '38000000-0000-4000-8000-000000000002', '2026-09-24')->>'claimed')::boolean,
  false,
  'a second Device cannot claim the same day'
);
select is(
  public.complete_tendo_pa_brief('28000000-0000-4000-8000-000000000001', '2026-09-24',
    (select claim_token from public.pa_brief_claims where brief_date = '2026-09-24')),
  true,
  'the winning Device can complete its claim'
);
select is(
  (public.claim_tendo_pa_brief('28000000-0000-4000-8000-000000000001', '38000000-0000-4000-8000-000000000002', '2026-09-24')->>'claimed')::boolean,
  false,
  'a completed day cannot be claimed again'
);
select is(
  (public.claim_tendo_pa_brief('28000000-0000-4000-8000-000000000001', '38000000-0000-4000-8000-000000000002', '2026-09-25')->>'claimed')::boolean,
  true,
  'the next day can be claimed independently'
);
select is(
  public.release_tendo_pa_brief('28000000-0000-4000-8000-000000000001', '2026-09-25',
    (select claim_token from public.pa_brief_claims where brief_date = '2026-09-25')),
  true,
  'a failed generation releases the claim for retry'
);

select * from finish();
rollback;
