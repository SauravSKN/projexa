-- PROJEXA v2 Phase 03.2: Student personal & technical profile table

create table if not exists projexa.student_profiles (
  student_id uuid primary key references projexa.profiles(id) on delete cascade,
  technical_skills text[] not null default '{}',
  programming_languages text[] not null default '{}',
  soft_skills text[] not null default '{}',
  experience text not null default '' check (length(experience) <= 1500),
  interests text not null default '' check (length(interests) <= 1000),
  leadership_preference text check (
    leadership_preference is null
    or leadership_preference in ('prefer_leader', 'prefer_member', 'either')
  ),
  github_url text not null default '' check (length(github_url) <= 300),
  portfolio_url text not null default '' check (length(portfolio_url) <= 300),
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
