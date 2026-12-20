-- PROJEXA v2 Phase 05: Admin Workspace — Academic Sessions, Institutional Classifications,
-- Mentor Department & Reassignment History, and Login Activity Tracking.

alter table projexa.profiles
  add column if not exists department text,
  add column if not exists last_login_at timestamptz;

alter table projexa.academic_sessions
  add column if not exists eligible_departments text[] not null default '{}',
  add column if not exists eligible_semesters text[] not null default '{}',
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references projexa.profiles(id),
  add column if not exists archive_reason text;

update projexa.academic_sessions
set eligible_departments = array[btrim(department)]
where cardinality(eligible_departments) = 0 and btrim(coalesce(department, '')) <> '';

update projexa.academic_sessions
set eligible_semesters = array[btrim(semester)]
where cardinality(eligible_semesters) = 0 and btrim(coalesce(semester, '')) <> '';

drop function if exists projexa.student_matches_session(projexa.academic_sessions, text, text);

create or replace function projexa.student_matches_session(
  s projexa.academic_sessions,
  dept text,
  batch_code text,
  sem text default null
) returns boolean
language sql stable as $$
  select s.state = 'active'
    and (
      lower(btrim(coalesce(s.department, ''))) = lower(btrim(coalesce(dept, '')))
      or exists (
        select 1 from unnest(s.eligible_departments) d
        where lower(btrim(d)) = lower(btrim(coalesce(dept, '')))
      )
    )
    and (
      batch_code is null
      or btrim(batch_code) = ''
      or upper(btrim(batch_code)) = any(s.eligible_batches)
    )
    and (
      sem is null
      or btrim(sem) = ''
      or cardinality(s.eligible_semesters) = 0
      or lower(btrim(sem)) = any(
        select lower(btrim(x)) from unnest(s.eligible_semesters) x
      )
      or lower(btrim(sem)) = lower(btrim(coalesce(s.semester, '')))
    )
$$;

create table if not exists projexa.academic_departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null unique,
  is_active boolean not null default true,
  created_by uuid references projexa.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists projexa.academic_batches (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  label text not null,
  is_active boolean not null default true,
  created_by uuid references projexa.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists projexa.academic_semesters (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  label text not null,
  department_code text,
  is_active boolean not null default true,
  created_by uuid references projexa.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists projexa.team_mentor_history (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references projexa.teams(id) on delete cascade,
  previous_mentor_id uuid references projexa.profiles(id),
  new_mentor_id uuid not null references projexa.profiles(id),
  assigned_by uuid not null references projexa.profiles(id),
  reason text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists team_mentor_history_team_idx
  on projexa.team_mentor_history(team_id, created_at desc);

-- Backfill existing departments, batches, and semesters safely
insert into projexa.academic_departments (code, name)
select distinct
  upper(regexp_replace(btrim(val), '[^A-Za-z0-9]+', '_', 'g')),
  btrim(val)
from (
  select department as val from projexa.academic_sessions where btrim(coalesce(department, '')) <> ''
  union
  select department as val from projexa.student_academics where btrim(coalesce(department, '')) <> ''
  union
  select 'Computer Science' as val
) d
on conflict do nothing;

insert into projexa.academic_batches (code, label)
select distinct
  upper(btrim(val)),
  upper(btrim(val))
from (
  select unnest(eligible_batches) as val from projexa.academic_sessions
  union
  select batch as val from projexa.student_academics where btrim(coalesce(batch, '')) <> ''
) b
where btrim(coalesce(val, '')) <> ''
on conflict do nothing;

insert into projexa.academic_semesters (code, label)
select distinct
  upper(regexp_replace(btrim(val), '[^A-Za-z0-9]+', '_', 'g')),
  btrim(val)
from (
  select semester as val from projexa.academic_sessions where btrim(coalesce(semester, '')) <> ''
  union
  select semester as val from projexa.student_academics where btrim(coalesce(semester, '')) <> ''
) s
on conflict do nothing;
