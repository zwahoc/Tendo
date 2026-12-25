begin;

alter table public.sync_mutations
  drop constraint sync_mutations_entity_type_check,
  add constraint sync_mutations_entity_type_check check (entity_type in (
    'planner_item', 'course', 'planner_attachment', 'grade_course',
    'grade_component', 'grade_settings', 'manual_session', 'result_term_label',
    'class_session', 'attendance_receipt', 'attendance_course_summary',
    'attendance_type_total', 'attendance_detail_record', 'official_result_term',
    'official_result_course', 'exam_timetable_record'
  ));

alter table public.sync_changes
  drop constraint sync_changes_entity_type_check,
  add constraint sync_changes_entity_type_check check (entity_type in (
    'planner_item', 'course', 'planner_attachment', 'grade_course',
    'grade_component', 'grade_settings', 'manual_session', 'result_term_label',
    'class_session', 'attendance_receipt', 'attendance_course_summary',
    'attendance_type_total', 'attendance_detail_record', 'official_result_term',
    'official_result_course', 'exam_timetable_record'
  ));

create table public.sync_conflicts (
  id uuid primary key,
  mutation_id uuid not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  tarumt_profile_id uuid not null,
  entity_type text not null,
  entity_id text not null check (char_length(entity_id) between 1 and 160),
  operation text not null check (operation in ('create', 'update', 'delete')),
  base_revision bigint not null check (base_revision > 0),
  cloud_revision bigint not null check (cloud_revision > 0),
  changed_fields text[] not null,
  local_payload jsonb not null check (jsonb_typeof(local_payload) = 'object'),
  cloud_payload jsonb not null check (jsonb_typeof(cloud_payload) = 'object'),
  status text not null default 'pending' check (status in ('pending', 'resolved_local', 'resolved_cloud')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  foreign key (device_id, user_id)
    references public.tendo_devices(id, user_id)
    on delete cascade,
  foreign key (tarumt_profile_id, user_id)
    references public.tarumt_profiles(id, user_id)
    on delete cascade
);

create index sync_conflicts_owner_status
  on public.sync_conflicts(user_id, status, created_at desc);

create table public.courses (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  course_code text not null check (char_length(course_code) between 1 and 30),
  course_name text check (course_name is null or char_length(course_name) <= 160),
  class_types text[] not null default '{}',
  sources text[] not null default '{}',
  pinned boolean not null default true,
  revision bigint not null default 1 check (revision > 0),
  field_versions jsonb not null default '{}'::jsonb check (jsonb_typeof(field_versions) = 'object'),
  updated_by_device_id uuid references public.tendo_devices(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade,
  unique (user_id, tarumt_profile_id, course_code),
  check (class_types <@ array['lecture', 'tutorial', 'practical']::text[]),
  check (sources <@ array['tarumt', 'planner', 'grades', 'manual']::text[])
);

create table public.planner_attachments (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  planner_item_id uuid not null references public.planner_items(id) on delete cascade,
  filename text not null check (char_length(filename) between 1 and 255),
  storage_path text check (storage_path is null or char_length(storage_path) <= 1000),
  content_hash text check (content_hash is null or char_length(content_hash) <= 128),
  mime_type text check (mime_type is null or char_length(mime_type) <= 160),
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  revision bigint not null default 1 check (revision > 0),
  field_versions jsonb not null default '{}'::jsonb check (jsonb_typeof(field_versions) = 'object'),
  updated_by_device_id uuid references public.tendo_devices(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade
);

create table public.grade_courses (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  course_code text not null check (char_length(course_code) between 1 and 30),
  course_name text not null check (char_length(course_name) between 1 and 160),
  credit_hours numeric not null check (credit_hours > 0 and credit_hours <= 30),
  target_percent numeric not null check (target_percent between 0 and 100),
  final_exam_weight numeric not null check (final_exam_weight between 0 and 100),
  projected_final_percent numeric check (projected_final_percent is null or projected_final_percent between 0 and 100),
  manual_grade_point numeric check (manual_grade_point is null or manual_grade_point between 0 and 4),
  component_weight_mode text check (component_weight_mode is null or component_weight_mode = 'coursework'),
  revision bigint not null default 1 check (revision > 0),
  field_versions jsonb not null default '{}'::jsonb check (jsonb_typeof(field_versions) = 'object'),
  updated_by_device_id uuid references public.tendo_devices(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade
);

create table public.grade_components (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  grade_course_id uuid not null references public.grade_courses(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  weight numeric not null check (weight between 0 and 100),
  score numeric check (score is null or score >= 0),
  expected_score numeric check (expected_score is null or expected_score >= 0),
  maximum numeric check (maximum is null or maximum > 0),
  confirmed boolean not null default false,
  revision bigint not null default 1 check (revision > 0),
  field_versions jsonb not null default '{}'::jsonb check (jsonb_typeof(field_versions) = 'object'),
  updated_by_device_id uuid references public.tendo_devices(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade,
  check (score is null or maximum is not null),
  check (expected_score is null or maximum is not null),
  check (score is null or score <= maximum),
  check (expected_score is null or expected_score <= maximum)
);

create table public.grade_settings (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  prior_cgpa numeric not null default 0 check (prior_cgpa between 0 and 4),
  total_earned_credits numeric not null default 0 check (total_earned_credits between 0 and 1000),
  transferred_credits numeric not null default 0 check (transferred_credits between 0 and 1000),
  other_ungraded_credits numeric not null default 0 check (other_ungraded_credits between 0 and 1000),
  revision bigint not null default 1 check (revision > 0),
  field_versions jsonb not null default '{}'::jsonb check (jsonb_typeof(field_versions) = 'object'),
  updated_by_device_id uuid references public.tendo_devices(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade,
  unique (user_id, tarumt_profile_id),
  check (transferred_credits + other_ungraded_credits <= total_earned_credits)
);

create table public.manual_sessions (
  id text primary key check (char_length(id) between 1 and 160),
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  course_code text not null check (char_length(course_code) between 1 and 30),
  course_name text not null check (char_length(course_name) between 1 and 160),
  class_type text not null check (class_type in ('lecture', 'tutorial', 'practical', 'other')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  venue text not null check (char_length(venue) <= 160),
  lecturer text not null check (char_length(lecturer) <= 160),
  status text not null check (status in ('scheduled', 'attended', 'missed', 'on_leave', 'cancelled', 'replacement')),
  taken_at timestamptz,
  revision bigint not null default 1 check (revision > 0),
  field_versions jsonb not null default '{}'::jsonb check (jsonb_typeof(field_versions) = 'object'),
  updated_by_device_id uuid references public.tendo_devices(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade,
  check (ends_at > starts_at)
);

create table public.result_term_labels (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  session_key text not null check (char_length(session_key) between 1 and 30),
  label text not null check (char_length(label) <= 80),
  revision bigint not null default 1 check (revision > 0),
  field_versions jsonb not null default '{}'::jsonb check (jsonb_typeof(field_versions) = 'object'),
  updated_by_device_id uuid references public.tendo_devices(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade,
  unique (user_id, tarumt_profile_id, session_key)
);

create table public.class_sessions (
  id text not null check (char_length(id) between 1 and 160),
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  course_code text not null check (char_length(course_code) between 1 and 30),
  course_name text not null check (char_length(course_name) between 1 and 160),
  class_type text not null check (class_type in ('lecture', 'tutorial', 'practical', 'other')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  venue text not null check (char_length(venue) <= 160),
  lecturer text not null check (char_length(lecturer) <= 160),
  status text not null check (status in ('scheduled', 'attended', 'missed', 'on_leave', 'cancelled', 'replacement')),
  status_source text not null check (status_source in ('upstream', 'derived', 'manual')),
  duration_minutes integer not null check (duration_minutes > 0 and duration_minutes <= 1440),
  replacement boolean not null default false,
  taken_at timestamptz,
  observed_at timestamptz not null,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, tarumt_profile_id, id),
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade,
  check (ends_at > starts_at)
);

create table public.attendance_receipts (
  id text not null check (char_length(id) between 1 and 160),
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  course_code text not null check (char_length(course_code) between 1 and 30),
  course_name text not null check (char_length(course_name) between 1 and 160),
  class_details text not null,
  lecturer text not null check (char_length(lecturer) <= 160),
  venue text check (venue is null or char_length(venue) <= 160),
  class_time text check (class_time is null or char_length(class_time) <= 160),
  class_type text check (class_type is null or class_type in ('lecture', 'tutorial', 'practical', 'other')),
  class_starts_at timestamptz,
  class_ends_at timestamptz,
  taken_at timestamptz not null,
  percentage_after numeric check (percentage_after is null or percentage_after between 0 and 100),
  source text not null check (source in ('app_submission', 'upstream_observed')),
  observed_at timestamptz not null,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, tarumt_profile_id, id),
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade
);

create table public.attendance_course_summaries (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  course_code text not null check (char_length(course_code) between 1 and 30),
  course_name text not null check (char_length(course_name) between 1 and 160),
  rate numeric not null check (rate between 0 and 100),
  passes_upstream boolean not null,
  observed_at timestamptz not null,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade,
  unique (user_id, tarumt_profile_id, course_code)
);

create table public.attendance_type_totals (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  course_code text not null check (char_length(course_code) between 1 and 30),
  class_type text not null check (class_type in ('lecture', 'tutorial', 'practical', 'other')),
  present_count integer not null check (present_count >= 0),
  absent_count integer not null check (absent_count >= 0),
  on_leave_count integer not null check (on_leave_count >= 0),
  observed_at timestamptz not null,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade,
  unique (user_id, tarumt_profile_id, course_code, class_type)
);

create table public.attendance_detail_records (
  id text not null check (char_length(id) between 1 and 160),
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  course_code text not null check (char_length(course_code) between 1 and 30),
  class_date text not null check (char_length(class_date) <= 80),
  class_time text not null check (char_length(class_time) <= 80),
  class_type text not null check (class_type in ('lecture', 'tutorial', 'practical', 'other')),
  status text not null check (status in ('attended', 'missed', 'on_leave', 'unknown')),
  name text not null check (char_length(name) <= 160),
  remark text not null check (char_length(remark) <= 1000),
  observed_at timestamptz not null,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, tarumt_profile_id, id),
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade
);

create table public.official_result_terms (
  id text not null check (char_length(id) between 1 and 160),
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  result_scope text not null check (result_scope in ('current', 'history')),
  session_key text not null check (char_length(session_key) <= 30),
  semester_credits text not null check (char_length(semester_credits) <= 30),
  total_earned_credits text not null check (char_length(total_earned_credits) <= 30),
  exam_type_code text not null check (char_length(exam_type_code) <= 30),
  upstream_term_code text not null check (char_length(upstream_term_code) <= 30),
  gpa text not null check (char_length(gpa) <= 30),
  cgpa text not null check (char_length(cgpa) <= 30),
  release_date text not null check (char_length(release_date) <= 80),
  dean_list text not null check (char_length(dean_list) <= 160),
  observed_at timestamptz not null,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, tarumt_profile_id, id, result_scope),
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade
);

create table public.official_result_courses (
  id text not null check (char_length(id) between 1 and 200),
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  term_id text not null,
  result_scope text not null check (result_scope in ('current', 'history')),
  course_code text not null check (char_length(course_code) <= 30),
  course_name text not null check (char_length(course_name) <= 160),
  grade text not null check (char_length(grade) <= 30),
  previous_grade text not null check (char_length(previous_grade) <= 30),
  paper_type text not null check (char_length(paper_type) <= 30),
  sitting text not null check (char_length(sitting) <= 30),
  failed boolean not null,
  observed_at timestamptz not null,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, tarumt_profile_id, id, result_scope),
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade,
  foreign key (user_id, tarumt_profile_id, term_id, result_scope)
    references public.official_result_terms(user_id, tarumt_profile_id, id, result_scope)
    on delete cascade
);

create table public.exam_timetable_records (
  id text not null check (char_length(id) between 1 and 160),
  user_id uuid not null references auth.users(id) on delete cascade,
  tarumt_profile_id uuid not null,
  session_description text not null check (char_length(session_description) <= 160),
  candidate_index text not null check (char_length(candidate_index) <= 80),
  course_code text not null check (char_length(course_code) <= 30),
  course_name text not null check (char_length(course_name) <= 160),
  exam_date date not null,
  start_time time not null,
  duration_minutes integer not null check (duration_minutes > 0 and duration_minutes <= 1440),
  summary text not null check (char_length(summary) <= 500),
  exam_code text not null check (char_length(exam_code) <= 80),
  paper_code text not null check (char_length(paper_code) <= 80),
  sitting_code text not null check (char_length(sitting_code) <= 80),
  observed_at timestamptz not null,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, tarumt_profile_id, id),
  foreign key (tarumt_profile_id, user_id) references public.tarumt_profiles(id, user_id) on delete cascade
);

create index courses_owner_profile on public.courses(user_id, tarumt_profile_id, course_code) where deleted_at is null;
create index planner_attachments_owner_item on public.planner_attachments(user_id, planner_item_id) where deleted_at is null;
create index grade_courses_owner_profile on public.grade_courses(user_id, tarumt_profile_id) where deleted_at is null;
create index grade_components_owner_course on public.grade_components(user_id, grade_course_id) where deleted_at is null;
create index manual_sessions_owner_time on public.manual_sessions(user_id, tarumt_profile_id, starts_at) where deleted_at is null;
create index class_sessions_owner_time on public.class_sessions(user_id, tarumt_profile_id, starts_at) where deleted_at is null;
create index attendance_receipts_owner_time on public.attendance_receipts(user_id, tarumt_profile_id, taken_at desc) where deleted_at is null;
create index attendance_details_owner_course on public.attendance_detail_records(user_id, tarumt_profile_id, course_code) where deleted_at is null;
create index official_terms_owner_session on public.official_result_terms(user_id, tarumt_profile_id, session_key) where deleted_at is null;
create index exam_records_owner_date on public.exam_timetable_records(user_id, tarumt_profile_id, exam_date, start_time) where deleted_at is null;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'sync_conflicts', 'courses', 'planner_attachments', 'grade_courses',
    'grade_components', 'grade_settings', 'manual_sessions', 'result_term_labels',
    'class_sessions', 'attendance_receipts', 'attendance_course_summaries',
    'attendance_type_totals', 'attendance_detail_records', 'official_result_terms',
    'official_result_courses', 'exam_timetable_records'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from anon, authenticated', table_name);
    execute format('grant select on table public.%I to authenticated', table_name);
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select auth.uid()) = user_id)',
      table_name || '_select_own',
      table_name
    );
  end loop;
end $$;

update public.tendo_cloud_meta
set schema_version = 2, updated_at = now()
where singleton;

commit;
