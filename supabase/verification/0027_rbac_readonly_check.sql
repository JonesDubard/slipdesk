-- Read-only. Do not apply or rerun 0027 from this file.
-- Paste into the Supabase SQL editor or run via psql against local.
-- auth.uid() is null in the SQL editor, so this does not prove signed-in
-- visibility — it reports installed policy objects only.
--
-- PASS means:
--   1. The 4 broad "company members can manage …" policies are GONE
--   2. The 5 tables have staff-gated SELECT (or the company_members /
--      notifications variants from 0027)
--   3. employees / pay_run_lines / pay_runs / billing_events have the
--      staff-gated write (and pay_runs SELECT) policies from 0027
--
-- Also lists leftover policies on the touched tables whose qual/with_check
-- do not mention both is_company_staff() and my_company_id(), excluding
-- known-safe own-row / deny / invite cases flagged INFO.

-- 1. PASS / FAIL
with broad_still_present as (
  select c.relname as table_name, p.polname as policyname
  from pg_policy p
  join pg_class c on c.oid = p.polrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and p.polname in (
      'company members can manage employees',
      'company members can manage pay run lines',
      'company members can manage pay runs',
      'company members can manage billing'
    )
),
expected_select(table_name, policyname) as (
  values
    ('audit_log', 'audit_log_select'),
    ('employee_salary_history', 'employee_salary_history_select'),
    ('company_members', 'company_members_select'),
    ('notifications', 'notifications_select'),
    ('compliance_snapshots', 'compliance_snapshots_select'),
    ('pay_runs', 'pay_runs_select_staff'),
    ('billing_events', 'billing_events_select_staff')
),
expected_write(table_name, policyname, cmd) as (
  values
    ('employees', 'employees_insert_staff', 'a'),
    ('employees', 'employees_delete_staff', 'd'),
    ('pay_run_lines', 'pay_run_lines_insert_staff', 'a'),
    ('pay_run_lines', 'pay_run_lines_update_staff', 'w'),
    ('pay_run_lines', 'pay_run_lines_delete_staff', 'd'),
    ('pay_runs', 'pay_runs_insert_staff', 'a'),
    ('pay_runs', 'pay_runs_update_staff', 'w'),
    ('pay_runs', 'pay_runs_delete_staff', 'd'),
    ('billing_events', 'billing_events_insert_staff', 'a'),
    ('billing_events', 'billing_events_update_staff', 'w')
),
installed as (
  select
    c.relname as table_name,
    p.polname as policyname,
    p.polcmd,
    pg_get_expr(p.polqual, p.polrelid) as qual,
    pg_get_expr(p.polwithcheck, p.polrelid) as with_check
  from pg_policy p
  join pg_class c on c.oid = p.polrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
),
select_gaps as (
  select e.table_name, e.policyname
  from expected_select e
  where not exists (
    select 1
    from installed i
    where i.table_name = e.table_name
      and i.policyname = e.policyname
      and i.polcmd = 'r'
      and (
        (
          e.policyname = 'company_members_select'
          and coalesce(i.qual, '') like '%is_company_staff()%'
          and coalesce(i.qual, '') like '%my_company_id()%'
          and coalesce(i.qual, '') like '%auth.uid()%'
        )
        or (
          e.policyname = 'notifications_select'
          and coalesce(i.qual, '') like '%my_company_id()%'
          and coalesce(i.qual, '') like '%is_company_staff()%'
        )
        or (
          e.policyname not in ('company_members_select', 'notifications_select')
          and coalesce(i.qual, '') like '%is_company_staff()%'
          and coalesce(i.qual, '') like '%my_company_id()%'
        )
      )
  )
),
write_gaps as (
  select e.table_name, e.policyname, e.cmd
  from expected_write e
  where not exists (
    select 1
    from installed i
    where i.table_name = e.table_name
      and i.policyname = e.policyname
      and i.polcmd = e.cmd
      and (
        (
          e.cmd = 'a'
          and coalesce(i.with_check, '') like '%is_company_staff()%'
          and coalesce(i.with_check, '') like '%my_company_id()%'
        )
        or (
          e.cmd in ('w', 'd')
          and coalesce(i.qual, '') like '%is_company_staff()%'
          and coalesce(i.qual, '') like '%my_company_id()%'
        )
      )
  )
)
select
  case
    when (select count(*) from broad_still_present) = 0
     and (select count(*) from select_gaps) = 0
     and (select count(*) from write_gaps) = 0
    then 'PASS'
    else 'FAIL'
  end as result,
  (select count(*) from broad_still_present) as broad_policies_still_present,
  (select count(*) from select_gaps) as missing_or_unscoped_select_policies,
  (select count(*) from write_gaps) as missing_or_unscoped_write_policies,
  'Policy text decides PASS/FAIL. Known-safe tables (payslip_generations, payments, profiles, faqs) are excluded from leftover scan.' as note;

-- 2. Broad policies that must be absent (empty = good)
select table_name, policyname
from (
  select c.relname as table_name, p.polname as policyname
  from pg_policy p
  join pg_class c on c.oid = p.polrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and p.polname in (
      'company members can manage employees',
      'company members can manage pay run lines',
      'company members can manage pay runs',
      'company members can manage billing'
    )
) b
order by table_name, policyname;

-- 3. Migration history for 0027 (skip gracefully if schema_migrations absent)
drop table if exists pg_temp._0027_schema_migrations_check;

do $$
declare
  history_sql text := $hist$
    insert into pg_temp._0027_schema_migrations_check (version, name)
    select version, name
    from supabase_migrations.schema_migrations
    where version in ('0027')
       or version like '0027_%'
       or split_part(coalesce(name, ''), '_', 1) in ('0027')
    order by version
  $hist$;
begin
  create temp table _0027_schema_migrations_check (
    version text,
    name text
  );
  if to_regclass('supabase_migrations.schema_migrations') is null then
    insert into pg_temp._0027_schema_migrations_check (version, name)
    values ('SKIPPED', 'schema_migrations absent (hand-applied)');
  else
    execute history_sql;
  end if;
end $$;

select version, name
from pg_temp._0027_schema_migrations_check
order by version;

-- 4. Every RLS policy on tables 0027 touched
select
  c.relname as table_name,
  p.polname as policyname,
  case p.polcmd
    when 'r' then 'SELECT'
    when 'a' then 'INSERT'
    when 'w' then 'UPDATE'
    when 'd' then 'DELETE'
    when '*' then 'ALL'
    else p.polcmd::text
  end as cmd,
  coalesce(
    (
      select string_agg(rol.rolname, ', ' order by rol.rolname)
      from pg_roles rol
      where rol.oid = any (p.polroles)
    ),
    'public'
  ) as roles,
  pg_get_expr(p.polqual, p.polrelid) as qual,
  pg_get_expr(p.polwithcheck, p.polrelid) as with_check,
  case
    -- Expected staff-gated (or invite / own-notification variants)
    when p.polname in (
      'employees_select_staff',
      'employees_insert_staff',
      'employees_delete_staff',
      'employees_update_deny_portal',
      'pay_run_lines_select_staff',
      'pay_run_lines_insert_staff',
      'pay_run_lines_update_staff',
      'pay_run_lines_delete_staff',
      'pay_runs_select_staff',
      'pay_runs_insert_staff',
      'pay_runs_update_staff',
      'pay_runs_delete_staff',
      'billing_events_select_staff',
      'billing_events_insert_staff',
      'billing_events_update_staff',
      'audit_log_select',
      'employee_salary_history_select',
      'compliance_snapshots_select'
    )
      and (
        coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' ||
        coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
      ) like '%is_company_staff()%'
      and (
        coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' ||
        coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
      ) like '%my_company_id()%'
    then 'OK'
    when p.polname = 'company_members_select'
      and coalesce(pg_get_expr(p.polqual, p.polrelid), '') like '%is_company_staff()%'
      and coalesce(pg_get_expr(p.polqual, p.polrelid), '') like '%my_company_id()%'
    then 'OK'
    when p.polname = 'notifications_select'
      and coalesce(pg_get_expr(p.polqual, p.polrelid), '') like '%my_company_id()%'
      and coalesce(pg_get_expr(p.polqual, p.polrelid), '') like '%is_company_staff()%'
    then 'OK'
    -- Own-row / portal-safe
    when p.polname in ('employees_select_own', 'pay_run_lines_select_own')
    then 'INFO'
    -- 0001 write policies left intentionally company-only (not changed by 0027)
    when p.polname in (
      'audit_log_insert',
      'employee_salary_history_insert',
      'employee_salary_history_update',
      'compliance_snapshots_insert',
      'compliance_snapshots_update',
      'notifications_insert',
      'notifications_update',
      'company_members_insert',
      'company_members_update',
      'company_members_delete'
    )
    then 'INFO'
    -- Broad policies must not appear
    when p.polname like 'company members can manage%'
    then 'FAIL'
    -- Anything else on these tables without staff+tenant gate
    when (
      coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' ||
      coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
    ) not like '%is_company_staff()%'
      or (
        coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' ||
        coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
      ) not like '%my_company_id()%'
    then 'LEFTOVER'
    else 'OK'
  end as flag
from pg_policy p
join pg_class c on c.oid = p.polrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in (
    'employees',
    'pay_run_lines',
    'pay_runs',
    'billing_events',
    'audit_log',
    'employee_salary_history',
    'company_members',
    'notifications',
    'compliance_snapshots'
  )
order by c.relname, p.polname;
