# PROJEXA Architecture

## Monorepo Layout

```text
projexa-rebuild/
  client/                 React + TypeScript + Vite SPA
    src/
      components/         Shared accessible UI primitives
      features/           Domain modules (auth, future feature modules)
      layouts/            Single unified AppShell
      pages/              Route pages
      services/           Typed API client wrapper
      styles/             Warm Studio design tokens
  server/                 Express 4 REST API
    src/
      infrastructure/     Config, PostgreSQL/PGlite pool, migration runner, identity adapters
      middleware/         Session cookie, rate limiting, role guards
      modules/            Domain modules (accounts; future academics, teams, projects, etc.)
      tests/              Node test runner + Supertest integration tests
  packages/
    contracts/            Shared TypeScript interfaces & strict 3-role constants
    api-client/           Platform-neutral fetch wrapper
  supabase/
    migrations/           Ordered additive PostgreSQL migrations
  scripts/
    dev.mjs               Single unified local dev orchestrator
  docs/                   Architecture, design system, roadmap, reuse register
```

## Key Architectural Decisions (Phase 01)

1. **Modular Monolith API:** Domain logic is organized under `server/src/modules/<domain>` with clear `routes -> service -> repository` separation.
2. **Strict Three-Role Enforcement:** `student`, `mentor`, `admin` enforced identically in PostgreSQL enum `projexa.account_role`, backend validation/middleware, shared `packages/contracts`, and frontend route guards.
3. **Session Security:** Server-verified authentication issuing opaque `HttpOnly`, `SameSite=Lax` cookies (`__Host-projexa_session` in production) backed by SHA-256 token digests in `projexa.web_sessions`.
4. **Reliable Local Development:** `scripts/dev.mjs` pre-checks ports `5000`/`5173`, runs a single serialized PGlite instance in `.local-dev/pgdata`, and spawns Vite directly without `shell: true` to prevent orphaned processes and port conflicts.
