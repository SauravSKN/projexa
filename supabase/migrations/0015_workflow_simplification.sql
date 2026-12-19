-- PROJEXA Phase 03.9.2: Workflow Simplification (additive, preserves all historical data)

-- 1. Allow reason-only student meeting requests without student-supplied schedule/mode fields
alter table projexa.meeting_requests
  alter column meeting_date drop not null,
  alter column start_time drop not null,
  alter column duration_minutes drop not null,
  alter column mode drop not null;

alter table projexa.meeting_requests
  add column if not exists reason text not null default '';

update projexa.meeting_requests
set reason = coalesce(nullif(btrim(agenda), ''), title)
where btrim(reason) = '';

-- 2. Keep official_tasks.due_on nullable (already nullable) and add optional start_on deprecation comment
comment on column projexa.official_tasks.due_on is 'Deprecated in Phase 03.9.2; preserved for historical records.';
comment on table projexa.milestones is 'Retired from active UI/mutations in Phase 03.9.2; preserved for historical records.';
