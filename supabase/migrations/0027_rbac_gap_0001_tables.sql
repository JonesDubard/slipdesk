-- ============================================================================
-- SlipDesk — RBAC gap closure for 0001-era tables (0027)
-- ----------------------------------------------------------------------------
-- Postgres RLS is PERMISSIVE by default: multiple policies for the same
-- command are OR'd. A row is visible/writable if ANY matching policy passes.
--
-- Pre-0001 policies named "company members can manage …" grant ALL commands
-- with only `company_id = my_company_id()`. Migration 0011 tried to narrow
-- employees / pay_run_lines by dropping guessed names like
-- "Enable read access for company members" — those names never matched
-- production, so the broad policies stayed. Every later "narrow" SELECT
-- (employees_select_staff, pay_run_lines_select_staff, 0025 HR policies on
-- other tables) was ineffective on these four tables because the broad ALL
-- policy still ORs true for any same-company user, including portal employees.
--
-- This migration DROPS the four broad policies by their actual names (verified
-- against production pg_policy / 0000_baseline.sql) and adds explicit
-- staff-scoped policies. It also tightens SELECT on five 0001 tables that
-- only ever had `company_id = my_company_id()`.
--
-- Client-side app routes use the service-role admin client via
-- resolveAppCompanyAccess; these policies gate direct authenticated-client
-- access (and defense-in-depth if a route ever uses the user client).
--
-- Rollback (not applied by the migration runner):
--   supabase/rollback/0027_rbac_gap_0001_tables_down.sql
-- ============================================================================

begin;

-- ────────────────────────────────────────────────────────────────────────────
-- 1. Drop broad pre-0001 ALL policies (permissive OR bypass)
-- ────────────────────────────────────────────────────────────────────────────
drop policy if exists "company members can manage employees" on public.employees;
drop policy if exists "company members can manage pay run lines" on public.pay_run_lines;
drop policy if exists "company members can manage pay runs" on public.pay_runs;
drop policy if exists "company members can manage billing" on public.billing_events;

-- ────────────────────────────────────────────────────────────────────────────
-- 2. employees — keep existing select_staff / select_own / update_deny_portal;
--    add explicit staff INSERT/DELETE (writes previously came from the broad ALL)
-- ────────────────────────────────────────────────────────────────────────────
drop policy if exists employees_insert_staff on public.employees;
create policy employees_insert_staff on public.employees
  for insert with check (
    public.is_company_staff() and company_id = public.my_company_id()
  );

drop policy if exists employees_delete_staff on public.employees;
create policy employees_delete_staff on public.employees
  for delete using (
    public.is_company_staff() and company_id = public.my_company_id()
  );

-- ────────────────────────────────────────────────────────────────────────────
-- 3. pay_run_lines — keep select_staff / select_own; add staff write policies
-- ────────────────────────────────────────────────────────────────────────────
drop policy if exists pay_run_lines_insert_staff on public.pay_run_lines;
create policy pay_run_lines_insert_staff on public.pay_run_lines
  for insert with check (
    public.is_company_staff() and company_id = public.my_company_id()
  );

drop policy if exists pay_run_lines_update_staff on public.pay_run_lines;
create policy pay_run_lines_update_staff on public.pay_run_lines
  for update using (
    public.is_company_staff() and company_id = public.my_company_id()
  ) with check (
    public.is_company_staff() and company_id = public.my_company_id()
  );

drop policy if exists pay_run_lines_delete_staff on public.pay_run_lines;
create policy pay_run_lines_delete_staff on public.pay_run_lines
  for delete using (
    public.is_company_staff() and company_id = public.my_company_id()
  );

-- ────────────────────────────────────────────────────────────────────────────
-- 4. pay_runs — had no narrow policies at all after the broad drop
-- ────────────────────────────────────────────────────────────────────────────
drop policy if exists pay_runs_select_staff on public.pay_runs;
create policy pay_runs_select_staff on public.pay_runs
  for select using (
    public.is_company_staff() and company_id = public.my_company_id()
  );

drop policy if exists pay_runs_insert_staff on public.pay_runs;
create policy pay_runs_insert_staff on public.pay_runs
  for insert with check (
    public.is_company_staff() and company_id = public.my_company_id()
  );

drop policy if exists pay_runs_update_staff on public.pay_runs;
create policy pay_runs_update_staff on public.pay_runs
  for update using (
    public.is_company_staff() and company_id = public.my_company_id()
  ) with check (
    public.is_company_staff() and company_id = public.my_company_id()
  );

drop policy if exists pay_runs_delete_staff on public.pay_runs;
create policy pay_runs_delete_staff on public.pay_runs
  for delete using (
    public.is_company_staff() and company_id = public.my_company_id()
  );

-- ────────────────────────────────────────────────────────────────────────────
-- 5. billing_events — staff-only select/write
-- ────────────────────────────────────────────────────────────────────────────
drop policy if exists billing_events_select_staff on public.billing_events;
create policy billing_events_select_staff on public.billing_events
  for select using (
    public.is_company_staff() and company_id = public.my_company_id()
  );

drop policy if exists billing_events_insert_staff on public.billing_events;
create policy billing_events_insert_staff on public.billing_events
  for insert with check (
    public.is_company_staff() and company_id = public.my_company_id()
  );

drop policy if exists billing_events_update_staff on public.billing_events;
create policy billing_events_update_staff on public.billing_events
  for update using (
    public.is_company_staff() and company_id = public.my_company_id()
  ) with check (
    public.is_company_staff() and company_id = public.my_company_id()
  );

-- ────────────────────────────────────────────────────────────────────────────
-- 6. Five 0001 tables — replace company-only SELECT with staff-gated SELECT
--    (INSERT/UPDATE policies from 0001 are intentionally left alone)
-- ────────────────────────────────────────────────────────────────────────────
drop policy if exists audit_log_select on public.audit_log;
create policy audit_log_select on public.audit_log
  for select using (
    public.is_company_staff() and company_id = public.my_company_id()
  );

drop policy if exists employee_salary_history_select on public.employee_salary_history;
create policy employee_salary_history_select on public.employee_salary_history
  for select using (
    public.is_company_staff() and company_id = public.my_company_id()
  );

drop policy if exists company_members_select on public.company_members;
create policy company_members_select on public.company_members
  for select using (
    (public.is_company_staff() and company_id = public.my_company_id())
    or user_id = auth.uid()
    or (
      invited_email is not null
      and lower(invited_email) = lower(coalesce(auth.jwt()->>'email', ''))
    )
  );

drop policy if exists notifications_select on public.notifications;
create policy notifications_select on public.notifications
  for select using (
    company_id = public.my_company_id()
    and (user_id = auth.uid() or user_id is null or public.is_company_staff())
  );

drop policy if exists compliance_snapshots_select on public.compliance_snapshots;
create policy compliance_snapshots_select on public.compliance_snapshots
  for select using (
    public.is_company_staff() and company_id = public.my_company_id()
  );

commit;
