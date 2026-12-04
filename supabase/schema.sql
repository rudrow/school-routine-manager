-- School Routine Manager — Supabase schema
-- Run this in the Supabase SQL editor (Dashboard > SQL Editor > New query).
-- Then run seed.sql to load the 2026 Version 1 routine (490 entries).

create table if not exists classes (
  id bigint primary key,
  name text not null unique,
  form_teacher text not null default ''
);
create table if not exists teachers (
  id bigint primary key,
  name text not null unique,
  allow_overlap boolean not null default false,
  phone text not null default '',
  email text not null default ''
);
-- Teacher contacts for the free WhatsApp/email proxy notification
-- (added after the table was first created, for existing projects).
alter table teachers add column if not exists phone text not null default '';
alter table teachers add column if not exists email text not null default '';
create table if not exists subjects (
  id bigint generated always as identity primary key,
  name text not null unique,
  colour text not null default '#64748b'
);
create table if not exists rooms (
  id bigint generated always as identity primary key,
  name text not null unique
);
create table if not exists routine_versions (
  id bigint primary key,
  year int not null,
  label text not null,
  is_active boolean not null default false,
  note text not null default ''
);
create table if not exists routine_entries (
  id bigint generated always as identity primary key,
  version_id bigint not null references routine_versions(id) on delete cascade,
  class_id bigint not null references classes(id) on delete cascade,
  day text not null check (day in ('Sun','Mon','Tue','Wed','Thu')),
  period int not null check (period between 1 and 7),
  subject text not null default '',
  teacher_name text not null default '',
  room text not null default ''
);
create index if not exists idx_entries_version on routine_entries(version_id);
create index if not exists idx_entries_slot on routine_entries(day, period, teacher_name);
-- One period per class per slot. Without this, running seed.sql twice
-- inserted every period a second time and the app counted everything twice.
create unique index if not exists uq_entries_slot on routine_entries(version_id, class_id, day, period);
create table if not exists class_subject_mapping (
  class_id bigint not null references classes(id) on delete cascade,
  subject text not null,
  teacher text not null default '',
  periods_per_week int not null default 0,
  max_weekly int not null default 0,
  primary key (class_id, subject)
);
create table if not exists teacher_subjects (
  teacher text not null,
  subject text not null,
  primary key (teacher, subject)
);
create table if not exists teacher_overlap (
  teacher text not null,
  subject text not null,
  allow_multiple boolean not null default false,
  primary key (teacher, subject)
);
create table if not exists teacher_unavailable (
  id bigint generated always as identity primary key,
  teacher text not null,
  day int not null,
  period int not null
);
create table if not exists subject_limits (
  subject text primary key,
  max_weekly int not null
);
create table if not exists timetable_rules (
  id text primary key,
  label text not null,
  mode text not null default 'strict' check (mode in ('strict','preference','off')),
  scope text not null default 'Everyone'
);
-- Proxy log: who covered which class (monthly counts keep the load fair).
create table if not exists proxy_log (
  id bigint generated always as identity primary key,
  cover_date date not null,
  day int not null,
  period int not null check (period between 1 and 7),
  class_id bigint not null references classes(id) on delete cascade,
  subject text not null default '',
  absent_teacher text not null default '',
  cover_teacher text not null,
  note text not null default ''
);

-- Teacher leave: who is away on which date (drives the "On leave" cover view).
create table if not exists teacher_leave (
  id bigint generated always as identity primary key,
  teacher_name text not null,
  leave_date date not null,
  unique (teacher_name, leave_date)
);

-- Row Level Security: enabled, with open read/write policies for now.
-- Tighten these (e.g. auth.uid() checks) once Supabase Auth is added.
alter table classes enable row level security;
alter table teachers enable row level security;
alter table subjects enable row level security;
alter table rooms enable row level security;
alter table routine_versions enable row level security;
alter table routine_entries enable row level security;
alter table class_subject_mapping enable row level security;
alter table teacher_subjects enable row level security;
alter table teacher_overlap enable row level security;
alter table teacher_unavailable enable row level security;
alter table subject_limits enable row level security;
alter table timetable_rules enable row level security;
alter table proxy_log enable row level security;
alter table teacher_leave enable row level security;

do $$ declare t text; begin
  for t in select unnest(array['classes','teachers','subjects','rooms','routine_versions','routine_entries','class_subject_mapping','teacher_subjects','teacher_overlap','teacher_unavailable','subject_limits','timetable_rules','proxy_log','teacher_leave']) loop
    execute format('drop policy if exists "open read" on %I', t);
    execute format('create policy "open read" on %I for select using (true)', t);
    execute format('drop policy if exists "open write" on %I', t);
    execute format('create policy "open write" on %I for all using (true) with check (true)', t);
  end loop;
end $$;

-- NOTE: the "open write" policies above are the current state (anyone with the
-- link can change data). They will be replaced by signed-in-only policies
-- when Supabase Auth is added.
