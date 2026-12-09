# RBAC audit — deferred findings

## Context

Completed 2026-12. `0027_rbac_gap_0001_tables.sql` closed the primary gap
(broad pre-0001 policies on `employees` / `pay_run_lines` / `pay_runs` /
`billing_events`). Four issues identified but not fixed. Each has: severity,
exploitability, suggested fix, and affected files.

## Finding 1 — `profiles.company_id` escalation via payments

**Severity:** High (if exploited).

**Exploitability:** Requires a user who can UPDATE `profiles`, which is any
signed-in user per the `"Owners update"` policy.

**Details:** The `"Users can view own company payments"` policy on
`public.payments` resolves `company_id` via
`(select company_id from profiles where id = auth.uid())`. Any user can
UPDATE their own `profiles.company_id` to another company's UUID, then read
that company's billing records.

**Suggested fix:**

- (a) Add `WITH CHECK` to `"Owners update"` restricting `company_id` to the
  current value or null, **or**
- (b) Add a trigger on `profiles` preventing `company_id` changes from client
  contexts.

Prefer (b).

**Affected:** `0000_baseline.sql` (policy), new migration.

## Finding 2 — `my_company_id()` falls back to `profiles.company_id`

**Severity:** Medium.

**Exploitability:** Requires no ownership and no active membership, plus
`profile.company_id` set to an arbitrary UUID. Combined with finding 1, an
attacker can self-serve this state.

**Details:** In `my_company_id()` (`0000_baseline.sql`, originally 0002), the
final `return profile_id;` branch returns `profile.company_id` when the user
has no owned companies and no memberships. It does not verify the user is
authorized for that profile's `company_id`.

**Suggested fix:** Change the final `return profile_id;` to `return null;` so
the function fails closed when there is no authorization. Requires updating
`0000_baseline.sql` **and** a new 0028 migration that replaces the function,
because prod already has the current version baked in.

**Affected:** `0000_baseline.sql`, new migration.

## Finding 3 — `AppCompanyAccess.admin` typed as `unknown`

**Severity:** Low (defense-in-depth).

Every route in `src/app/api/` does `const db = access.admin as any` — 24 call
sites. This defeats TypeScript on the highest-risk surface in the codebase. A
missing `.eq('company_id', ...)` is not caught at compile time.

**Suggested fix:** Type `AppCompanyAccess.admin` as `SupabaseClient<Database>`
in `resolve-app-company.ts`. Remove all `as any` casts. This is mechanical and
safe — 0027 already narrowed the write surface, so service-role paths are the
remaining exposure.

**Affected:** `src/lib/auth/resolve-app-company.ts`, `src/app/api/**/*.ts`.

## Finding 4 — `/api/v1/employees` API-key auth path is unaudited

**Severity:** Unknown — not yet reviewed.

The API-key path in `src/app/api/v1/employees/route.ts` does not use
`resolveAppCompanyAccess` and calls `auth.admin` directly. It may have
different (or missing) tenant isolation guarantees than the browser-session
path.

**Suggested fix:** Audit `src/app/api/v1/**` and confirm every query is scoped
to the API-key's `company_id`.

**Affected:** `src/app/api/v1/**`, `api_keys` table queries.

## Not in scope for this audit

- Secure tokens (`secure_tokens`) — deny-all policy, reviewed, correct
- Employee credentials — deny-all policy, reviewed, correct
- Employee portal (`employee_credentials`, `employee_auth_events`) —
  reviewed, correct
- Multi-company `my_company_id()` semantics — intentional single-company
  per-user design, documented in `resolve-company.ts`
