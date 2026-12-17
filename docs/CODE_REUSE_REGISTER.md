# PROJEXA Code Reuse Register

Record of modules selectively reused and adapted from `D:\projexa-phase17` (branch `codex/phase18.1-mentor-workspace`) into `D:\projexa-rebuild`.

| New Target File | Original Source Path | Modifications Made | Reason for Reuse |
| :--- | :--- | :--- | :--- |
| `packages/api-client/index.ts` | `packages/api-client/index.ts` | Added optional `details` field on `ApiError`; clean TypeScript strict formatting. | Proven platform-neutral fetch wrapper with envelope error handling. |
| `packages/contracts/index.ts` | `packages/contracts/index.ts` | Removed `'hod'` role; restricted to `'student' \| 'mentor' \| 'admin'`; simplified to Phase 01 foundation contracts. | Consistent shared DTOs across API and SPA. |
| `server/src/infrastructure/config.js` | `server/src/infrastructure/config.js` | Simplified to core DB, Supabase, session cookie, and local dev path settings. | Proven environment validation and `__Host-` production cookie naming. |
| `server/src/infrastructure/supabase.js` | `server/src/infrastructure/supabase.js` + `devLocal.js` | Combined Supabase Auth adapter with clean `scrypt` local dev identity adapter. | Proven auth separation between hosted Supabase and local dev/tests. |
| `server/src/middleware/accountAccess.js` | `server/src/middleware/accountAccess.js` | Removed `hod` and `governance` middleware; kept `token`, `session`, `passwordReady`, `administrator`, and `limitRequests`. | Proven HttpOnly cookie parsing and rate-limiting middleware. |
| `server/src/modules/accounts/validation.js` | `server/src/modules/accounts/validation.js` | Removed `hod` role and `hodProvisionInput`; enforced 3-role `ROLES` and Admin-only `accountInput`. | Proven input validation and `ApiError` error model. |
| `server/src/modules/accounts/accountService.js` | `server/src/modules/accounts/accountService.js` | Removed HOD department checks and lifecycle hooks; retained session TTL, temp password expiry, and self-deactivation block. | Proven transactional account & session security logic. |
| `server/src/modules/accounts/accountRoutes.js` | `server/src/modules/accounts/accountRoutes.js` | Removed `/hod/*` and `/internal/hods` routes; retained `/auth/*`, `/me`, and `/admin/*`. | Proven REST endpoint structure and cookie configuration. |
| `supabase/migrations/0001_foundation.sql` | `supabase/migrations/20261203000100_accounts.sql` | Consolidated schema with 3-role `account_role` enum (`student`, `mentor`, `admin`) and `Asia/Kolkata` helper. | Proven PostgreSQL schema foundation without legacy HOD/allocation debt. |
| `client/src/styles/tokens.css` & `client/src/components/ui.tsx` | `client/src/styles/tokens.css` & `client/src/components/ui.tsx` | Extracted Warm Studio palette, typography, and core accessible primitives (`Button`, `Card`, `Badge`, `Input`, `Field`, `Notice`, states). | Preserves Warm Studio visual identity without dual-shell CSS bloat. |
