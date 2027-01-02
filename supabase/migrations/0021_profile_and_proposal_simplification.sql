-- PROJEXA: Checkpoint 2 — Student Profile & Proposal Simplification (additive, preserves historical data)

alter table projexa.student_profiles
  add column if not exists mobile_number text not null default ''
    check (length(mobile_number) <= 20),
  add column if not exists professional_links text[] not null default '{}';

-- Non-destructive backfill of professional_links from historical github_url / portfolio_url
update projexa.student_profiles
set professional_links = array_remove(
  array[
    nullif(btrim(github_url), ''),
    nullif(btrim(portfolio_url), '')
  ],
  null
)
where cardinality(professional_links) = 0
  and (btrim(coalesce(github_url, '')) <> '' or btrim(coalesce(portfolio_url, '')) <> '');
