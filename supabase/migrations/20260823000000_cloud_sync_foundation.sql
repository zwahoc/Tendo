begin;

create table public.tendo_cloud_meta (
  singleton boolean primary key default true check (singleton),
  schema_version integer not null check (schema_version > 0),
  updated_at timestamptz not null default now()
);

insert into public.tendo_cloud_meta(singleton, schema_version)
values (true, 1);

alter table public.tendo_cloud_meta enable row level security;
revoke all on table public.tendo_cloud_meta from anon, authenticated;

create or replace function public.get_tendo_cloud_schema_version()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select schema_version from public.tendo_cloud_meta where singleton;
$$;

revoke all on function public.get_tendo_cloud_schema_version() from public;
grant execute on function public.get_tendo_cloud_schema_version() to anon, authenticated;

create table public.tendo_devices (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 80),
  platform text not null check (platform in ('macos', 'windows', 'web')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (id, user_id)
);

create table public.tarumt_profiles (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  student_id text not null check (char_length(student_id) between 1 and 30),
  label text not null check (char_length(label) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, student_id),
  unique (id, user_id)
);

create table public.planner_items (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  type text not null check (type in ('assignment', 'midterm', 'practical_test', 'presentation', 'fyp', 'final_exam', 'special')),
  title text not null check (char_length(title) between 1 and 160),
  course_code text check (course_code is null or char_length(course_code) <= 30),
  due_date date not null,
  due_time time,
  priority text not null check (priority in ('none', 'low', 'medium', 'high')),
  status text not null check (status in ('planned', 'started', 'submitted', 'graded')),
  notes text not null default '' check (char_length(notes) <= 5000),
  reference_url text check (reference_url is null or char_length(reference_url) <= 2000),
  submission_url text check (submission_url is null or char_length(submission_url) <= 2000),
  pinned_at timestamptz,
  revision bigint not null default 1 check (revision > 0),
  field_versions jsonb not null default '{}'::jsonb check (jsonb_typeof(field_versions) = 'object'),
  updated_by_device_id uuid references public.tendo_devices(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (tarumt_profile_id, user_id)
    references public.tarumt_profiles(id, user_id)
    on delete cascade,
  check (status in ('planned', 'started') or pinned_at is null)
);

create index planner_items_owner_profile_due
  on public.planner_items(user_id, tarumt_profile_id, due_date, due_time)
  where deleted_at is null;

create index planner_items_owner_revision
  on public.planner_items(user_id, revision);

create table public.sync_mutations (
  mutation_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  tarumt_profile_id uuid not null,
  entity_type text not null check (entity_type in ('planner_item')),
  entity_id text not null check (char_length(entity_id) between 1 and 160),
  operation text not null check (operation in ('create', 'update', 'delete')),
  base_revision bigint check (base_revision is null or base_revision > 0),
  changed_fields text[] not null default '{}',
  applied_revision bigint check (applied_revision is null or applied_revision > 0),
  result text not null check (result in ('applied', 'conflict')),
  result_payload jsonb not null default '{}'::jsonb check (jsonb_typeof(result_payload) = 'object'),
  applied_at timestamptz not null default now(),
  foreign key (device_id, user_id)
    references public.tendo_devices(id, user_id)
    on delete cascade,
  foreign key (tarumt_profile_id, user_id)
    references public.tarumt_profiles(id, user_id)
    on delete cascade
);

create index sync_mutations_owner_time
  on public.sync_mutations(user_id, applied_at desc);

create table public.sync_changes (
  sequence bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  entity_type text not null check (entity_type in ('planner_item')),
  entity_id text not null check (char_length(entity_id) between 1 and 160),
  operation text not null check (operation in ('upsert', 'delete')),
  revision bigint not null check (revision > 0),
  changed_fields text[] not null default '{}',
  changed_at timestamptz not null default now(),
  foreign key (tarumt_profile_id, user_id)
    references public.tarumt_profiles(id, user_id)
    on delete cascade
);

create index sync_changes_owner_sequence
  on public.sync_changes(user_id, sequence);

alter table public.tendo_devices enable row level security;
alter table public.tarumt_profiles enable row level security;
alter table public.planner_items enable row level security;
alter table public.sync_mutations enable row level security;
alter table public.sync_changes enable row level security;

revoke all on table public.tendo_devices from anon, authenticated;
revoke all on table public.tarumt_profiles from anon, authenticated;
revoke all on table public.planner_items from anon, authenticated;
revoke all on table public.sync_mutations from anon, authenticated;
revoke all on table public.sync_changes from anon, authenticated;
revoke all on sequence public.sync_changes_sequence_seq from anon, authenticated;

grant select, insert, update, delete on table public.tendo_devices to authenticated;
grant select, insert, update, delete on table public.tarumt_profiles to authenticated;
grant select on table public.planner_items to authenticated;
grant select on table public.sync_mutations to authenticated;
grant select on table public.sync_changes to authenticated;

create policy tendo_devices_select_own
  on public.tendo_devices for select to authenticated
  using ((select auth.uid()) = user_id);

create policy tendo_devices_insert_own
  on public.tendo_devices for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy tendo_devices_update_own
  on public.tendo_devices for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy tendo_devices_delete_own
  on public.tendo_devices for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy tarumt_profiles_select_own
  on public.tarumt_profiles for select to authenticated
  using ((select auth.uid()) = user_id);

create policy tarumt_profiles_insert_own
  on public.tarumt_profiles for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy tarumt_profiles_update_own
  on public.tarumt_profiles for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy tarumt_profiles_delete_own
  on public.tarumt_profiles for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy planner_items_select_own
  on public.planner_items for select to authenticated
  using ((select auth.uid()) = user_id);

create policy sync_mutations_select_own
  on public.sync_mutations for select to authenticated
  using ((select auth.uid()) = user_id);

create policy sync_changes_select_own
  on public.sync_changes for select to authenticated
  using ((select auth.uid()) = user_id);

commit;
