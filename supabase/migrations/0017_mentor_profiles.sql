-- PROJEXA v2 Phase 04: Mentor professional profile table

create table if not exists projexa.mentor_profiles (
  mentor_id uuid primary key references projexa.profiles(id) on delete cascade,
  designation text not null default '' check (length(designation) <= 120),
  qualifications text not null default '' check (length(qualifications) <= 250),
  technical_expertise text[] not null default '{}',
  specialization text not null default '' check (length(specialization) <= 250),
  teaching_experience text not null default '' check (length(teaching_experience) <= 1500),
  industry_experience text not null default '' check (length(industry_experience) <= 1500),
  bio text not null default '' check (length(bio) <= 1500),
  contact_details text not null default '' check (length(contact_details) <= 300),
  github_url text not null default '' check (length(github_url) <= 300),
  linkedin_url text not null default '' check (length(linkedin_url) <= 300),
  avatar_object_key text,
  avatar_mime_type text check (
    avatar_mime_type is null
    or avatar_mime_type in ('image/png', 'image/jpeg', 'image/webp')
  ),
  avatar_size_bytes bigint check (
    avatar_size_bytes is null
    or avatar_size_bytes between 1 and 2097152
  ),
  avatar_updated_at timestamptz,
  updated_at timestamptz not null default now()
);
