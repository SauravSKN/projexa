-- PROJEXA v2 Phase 03.3.1: Centralized persistent in-app notifications

create table if not exists projexa.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references projexa.profiles(id) on delete cascade,
  event_type text not null,
  title text not null check (length(btrim(title)) between 1 and 140),
  message text not null check (length(btrim(message)) between 1 and 500),
  entity_type text,
  entity_id uuid,
  href text not null default '/' check (href ~ '^/[^/].*' or href = '/'),
  dedup_key text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (recipient_id, dedup_key)
);

create index if not exists notifications_inbox_idx
  on projexa.notifications(recipient_id, created_at desc, id desc);

create index if not exists notifications_unread_idx
  on projexa.notifications(recipient_id)
  where read_at is null;
