-- PROJEXA: Checkpoint 3 — Department, Division & Automatic Team Numbering (additive, preserves historical data)

alter table projexa.student_academics
  add column if not exists division text;

alter table projexa.teams
  add column if not exists department text,
  add column if not exists division text,
  add column if not exists disbanded_at timestamptz,
  add column if not exists disbanded_by uuid references projexa.profiles(id),
  add column if not exists disband_reason text;

alter table projexa.teams
  drop constraint if exists teams_state_check;

alter table projexa.teams
  add constraint teams_state_check
  check (state in ('forming', 'approved', 'rejected', 'disbanded'));

-- Relax session-wide group_number uniqueness so disbanded team codes can be reused
-- while preserving historical team rows and enforcing uniqueness on active teams.
alter table projexa.teams
  drop constraint if exists teams_session_id_group_number_key;

create unique index if not exists teams_active_group_number_uniq
  on projexa.teams(session_id, upper(coalesce(department, '')), upper(coalesce(division, '')), group_number)
  where group_number is not null and state <> 'disbanded';

create unique index if not exists teams_active_session_group_uniq
  on projexa.teams(session_id, group_number)
  where group_number is not null and state <> 'disbanded';

create index if not exists student_academics_dept_div_idx
  on projexa.student_academics(lower(coalesce(department, '')), upper(coalesce(division, '')));

-- Ensure CO, IT, EJ departments exist in institutional classifications
insert into projexa.academic_departments (code, name)
values
  ('CO', 'Computer Engineering'),
  ('IT', 'Information Technology'),
  ('EJ', 'Electronics Engineering')
on conflict do nothing;

-- Update student_matches_session so canonical department codes (CO/IT/EJ) match their full names too
create or replace function projexa.student_matches_session(
  s projexa.academic_sessions,
  dept text,
  batch_code text,
  sem text default null
) returns boolean
language sql stable as $$
  with norm as (
    select
      case upper(btrim(coalesce(dept, '')))
        when 'CO' then 'CO'
        when 'COMPUTER ENGINEERING' then 'CO'
        when 'IT' then 'IT'
        when 'INFORMATION TECHNOLOGY' then 'IT'
        when 'EJ' then 'EJ'
        when 'ELECTRONICS ENGINEERING' then 'EJ'
        else upper(btrim(coalesce(dept, '')))
      end as stu_dept,
      case upper(btrim(coalesce(s.department, '')))
        when 'CO' then 'CO'
        when 'COMPUTER ENGINEERING' then 'CO'
        when 'IT' then 'IT'
        when 'INFORMATION TECHNOLOGY' then 'IT'
        when 'EJ' then 'EJ'
        when 'ELECTRONICS ENGINEERING' then 'EJ'
        else upper(btrim(coalesce(s.department, '')))
      end as sess_dept
  )
  select s.state = 'active'
    and (
      (select stu_dept from norm) = (select sess_dept from norm)
      or exists (
        select 1 from unnest(s.eligible_departments) d
        where (
          case upper(btrim(coalesce(d, '')))
            when 'CO' then 'CO'
            when 'COMPUTER ENGINEERING' then 'CO'
            when 'IT' then 'IT'
            when 'INFORMATION TECHNOLOGY' then 'IT'
            when 'EJ' then 'EJ'
            when 'ELECTRONICS ENGINEERING' then 'EJ'
            else upper(btrim(coalesce(d, '')))
          end
        ) = (select stu_dept from norm)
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
