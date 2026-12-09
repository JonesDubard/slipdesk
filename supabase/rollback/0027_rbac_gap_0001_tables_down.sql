-- Restores pre-0027 RLS on the four broad-managed tables and five 0001 tables.
-- Recreates the permissive ALL policies from 0000_baseline.sql and drops the
-- narrow policies added by 0027. Kept outside supabase/migrations so a
-- migration runner does not apply it forward.

begin;

-- ── Drop policies added by 0027 ─────────────────────────────────────────────
drop policy if exists employees_insert_staff on public.employees;
drop policy if exists employees_delete_staff on public.employees;

drop policy if exists pay_run_lines_insert_staff on public.pay_run_lines;
drop policy if exists pay_run_lines_update_staff on public.pay_run_lines;
drop policy if exists pay_run_lines_delete_staff on public.pay_run_lines;

drop policy if exists pay_runs_select_staff on public.pay_runs;
drop policy if exists pay_runs_insert_staff on public.pay_runs;
drop policy if exists pay_runs_update_staff on public.pay_runs;
drop policy if exists pay_runs_delete_staff on public.pay_runs;

drop policy if exists billing_events_select_staff on public.billing_events;
drop policy if exists billing_events_insert_staff on public.billing_events;
drop policy if exists billing_events_update_staff on public.billing_events;

-- ── Restore broad pre-0001 ALL policies (exact text from 0000_baseline.sql) ─
drop policy if exists "company members can manage employees" on public.employees;
create policy "company members can manage employees" on public.employees
  using (company_id = public.my_company_id());

drop policy if exists "company members can manage pay run lines" on public.pay_run_lines;
create policy "company members can manage pay run lines" on public.pay_run_lines
  using (company_id = public.my_company_id());

drop policy if exists "company members can manage pay runs" on public.pay_runs;
create policy "company members can manage pay runs" on public.pay_runs
  using (company_id = public.my_company_id());

drop policy if exists "company members can manage billing" on public.billing_events;
create policy "company members can manage billing" on public.billing_events
  using (company_id = public.my_company_id());

-- ── Restore original SELECT on the five 0001 tables ─────────────────────────
drop policy if exists audit_log_select on public.audit_log;
create policy audit_log_select on public.audit_log
  for select using (company_id = public.my_company_id());

drop policy if exists employee_salary_history_select on public.employee_salary_history;
create policy employee_salary_history_select on public.employee_salary_history
  for select using (company_id = public.my_company_id());

drop policy if exists company_members_select on public.company_members;
create policy company_members_select on public.company_members
  for select using (company_id = public.my_company_id());

drop policy if exists notifications_select on public.notifications;
create policy notifications_select on public.notifications
  for select using (company_id = public.my_company_id());

drop policy if exists compliance_snapshots_select on public.compliance_snapshots;
create policy compliance_snapshots_select on public.compliance_snapshots
  for select using (company_id = public.my_company_id());

commit;
