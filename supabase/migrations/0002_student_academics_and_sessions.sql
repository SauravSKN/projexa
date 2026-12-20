-- PROJEXA v2 Phase 02: Student academic identifiers (roll_number, semester) & session matching helper

alter table projexa.student_academics
  add column if not exists roll_number text unique,
  add column if not exists semester text;

create or replace function projexa.student_matches_session(
  s projexa.academic_sessions,
  dept text,
  batch_code text
) returns boolean
language sql stable as $$
  select s.state = 'active'
    and lower(btrim(s.department)) = lower(btrim(dept))
    and (
      batch_code is null
      or btrim(batch_code) = ''
      or upper(btrim(batch_code)) = any(s.eligible_batches)
    )
$$;
