-- Checkpoint 5: Notifications & Communication Center

alter table projexa.notifications
  drop constraint if exists notifications_category_check;

alter table projexa.notifications
  add constraint notifications_category_check check (
    category in (
      'team',
      'student_requests',
      'account',
      'academic_updates',
      'project',
      'task',
      'evidence',
      'milestone',
      'meeting',
      'final_submission',
      'announcement',
      'task_instruction',
      'document_request'
    )
  );

create table if not exists projexa.communication_broadcasts (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references projexa.profiles(id) on delete restrict,
  sender_role text not null check (sender_role in ('admin', 'mentor')),
  category text not null check (
    category in (
      'general_announcement',
      'important_announcement',
      'task_instruction',
      'document_request',
      'institutional_message'
    )
  ),
  title text not null,
  message text not null,
  is_important boolean not null default false,
  external_link text,
  submission_instructions text,
  submission_deadline timestamptz,
  requires_acknowledgement boolean not null default false,
  requires_upload boolean not null default false,
  target_scope text not null check (
    target_scope in (
      'all_students',
      'all_mentors',
      'selected_students',
      'academic_session',
      'department',
      'division',
      'teams',
      'assigned_students',
      'assigned_teams'
    )
  ),
  target_filters jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists projexa.communication_deliveries (
  id uuid primary key default gen_random_uuid(),
  broadcast_id uuid not null references projexa.communication_broadcasts(id) on delete cascade,
  recipient_id uuid not null references projexa.profiles(id) on delete cascade,
  notification_id uuid references projexa.notifications(id) on delete set null,
  read_at timestamptz,
  acknowledged_at timestamptz,
  email_status text not null default 'not_required' check (
    email_status in ('not_required', 'pending', 'sent', 'failed', 'unconfigured')
  ),
  email_error text,
  email_attempts integer not null default 0,
  email_sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (broadcast_id, recipient_id)
);

create table if not exists projexa.communication_uploads (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references projexa.communication_deliveries(id) on delete cascade,
  broadcast_id uuid not null references projexa.communication_broadcasts(id) on delete cascade,
  student_id uuid not null references projexa.profiles(id) on delete cascade,
  object_key text not null,
  original_name text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0),
  sha256 text not null,
  uploaded_at timestamptz not null default now(),
  unique (delivery_id, original_name, sha256)
);

create index if not exists idx_comm_broadcasts_sender_created
  on projexa.communication_broadcasts (sender_id, created_at desc);

create index if not exists idx_comm_deliveries_recipient_created
  on projexa.communication_deliveries (recipient_id, created_at desc);

create index if not exists idx_comm_deliveries_broadcast
  on projexa.communication_deliveries (broadcast_id);

create index if not exists idx_comm_uploads_delivery
  on projexa.communication_uploads (delivery_id, uploaded_at desc);

create index if not exists idx_comm_uploads_broadcast_student
  on projexa.communication_uploads (broadcast_id, student_id);
