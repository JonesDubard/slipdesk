# Migrations

Up migrations live in `supabase/migrations/` and are applied automatically by the Supabase CLI in lexicographic order. Down (rollback) migrations live in `supabase/rollback/` and are run manually when needed. Never place `*_down.sql` files in `supabase/migrations/` — because `d` sorts before `s`, they would run before their matching up migration and break `supabase db reset` on a fresh database.

## CI Validation

Every PR runs `supabase db reset` and all `supabase/verification/*.sql` scripts against the local DB. If a migration breaks RLS, CI fails. See [`.github/workflows/README.md`](../.github/workflows/README.md).
