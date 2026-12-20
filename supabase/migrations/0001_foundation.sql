-- PROJEXA v2 Phase 01: Consolidated Foundation Schema
-- Strictly enforces the three-role model: student, mentor, admin.

create schema if not exists projexa;

create or replace function projexa.institution_date() returns date
language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

do $$ begin
  create type projexa.account_role as enum ('student', 'mentor', 'admin');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type projexa.account_status as enum ('active', 'disabled');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type projexa.session_state as enum ('draft', 'active', 'closed');
exception when duplicate_object then null;
end $$;

create table if not exists projexa.academic_sessions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  label text not null,
  academic_year text not null,
  semester text not null,
  department text not null,
  eligible_batches text[] not null default '{}',
  state projexa.session_state not null default 'draft',
  starts_on date not null,
  ends_on date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint academic_sessions_dates_valid check (starts_on <= ends_on),
  constraint academic_sessions_batches_nonempty check (cardinality(eligible_batches) between 1 and 30)
);

create table if not exists projexa.profiles (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  full_name text not null,
  role projexa.account_role not null,
  status projexa.account_status not null default 'active',
  must_change_password boolean not null default true,
  temporary_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_email_lower check (email = lower(btrim(email)))
);

create table if not exists projexa.student_academics (
  profile_id uuid primary key references projexa.profiles(id) on delete cascade,
  enrollment text not null unique,
  department text not null,
  academic_session_id uuid references projexa.academic_sessions(id),
  batch text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists projexa.web_sessions (
  token_digest text primary key,
  profile_id uuid not null references projexa.profiles(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists web_sessions_profile_idx on projexa.web_sessions(profile_id);
create index if not exists web_sessions_expires_idx on projexa.web_sessions(expires_at);

create table if not exists projexa.pending_accounts (
  request_id uuid primary key default gen_random_uuid(),
  actor_id uuid references projexa.profiles(id),
  email text not null,
  role projexa.account_role not null,
  created_at timestamptz not null default now()
);

create table if not exists projexa.audit_events (
  id bigserial primary key,
  actor_id uuid references projexa.profiles(id),
  target_id uuid references projexa.profiles(id),
  action text not null,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_events_created_idx on projexa.audit_events(created_at desc);

-- Local/dev credential store (unused when Supabase Auth is active in production)
create table if not exists projexa.local_credentials (
  profile_id uuid primary key references projexa.profiles(id) on delete cascade,
  password_hash text not null,
  updated_at timestamptz not null default now()
);

create table if not exists projexa.schema_migrations (
  filename text primary key,
  applied_at timestamptz not null default now()
);
