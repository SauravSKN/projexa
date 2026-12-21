-- PROJEXA Phase 08.1.2: Encrypted short-lived temporary credential storage for Admin retrieval

create table if not exists projexa.temporary_credentials (
  profile_id uuid primary key references projexa.profiles(id) on delete cascade,
  ciphertext text not null,
  iv text not null,
  auth_tag text not null,
  key_version integer not null default 1,
  expires_at timestamptz not null,
  created_by uuid references projexa.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists temporary_credentials_expires_idx
  on projexa.temporary_credentials(expires_at);
