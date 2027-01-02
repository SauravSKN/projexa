-- PROJEXA: Meeting Completion and Verification (additive, preserves all historical records)

alter table projexa.meetings
  add column if not exists completion_description text;

create table if not exists projexa.meeting_verifications (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null,
  student_id uuid not null,
  description text not null check (length(btrim(description)) between 5 and 3000),
  submitted_at timestamptz not null default now(),
  unique (meeting_id, student_id),
  foreign key (meeting_id, student_id)
    references projexa.meeting_participants(meeting_id, student_id)
    on delete cascade
);

create index if not exists meeting_verifications_meeting_idx
  on projexa.meeting_verifications(meeting_id, submitted_at asc);
