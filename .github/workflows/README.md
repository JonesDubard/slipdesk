# GitHub Actions workflows

## CI (`.github/workflows/ci.yml`)

Runs on every push and pull request targeting `main` or `master`.

It verifies:

1. **TypeScript** — `npx tsc --noEmit`
2. **Production build** — `npm run build` (with dummy `NEXT_PUBLIC_*` env vars)
3. **Database migrations + RLS** — starts local Supabase, runs `supabase db reset --local`, then executes:
   - `supabase/verification/0025_tenant_scope_readonly_check.sql`
   - `supabase/verification/0027_rbac_readonly_check.sql`
   - `supabase/verification/0028_readonly_check.sql`
   - `supabase/verification/0029_readonly_check.sql`

If a migration breaks RLS or a verification script does not report `PASS`, the job fails.

Deployment remains on Vercel. E2E Playwright is out of scope for this workflow.
