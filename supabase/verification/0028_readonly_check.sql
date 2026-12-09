-- Read-only. Do not apply or rerun 0028 from this file.
-- PASS means the profiles.company_id guard trigger/function are installed
-- with the expected semantic checks, and key post-0027 policies remain.

-- 1. PASS / FAIL
with trigger_ok as (
  select exists (
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'profiles'
      and t.tgname = 'trg_guard_profiles_company_id'
      and not t.tgisinternal
      and t.tgenabled <> 'D'
  ) as ok
),
fn as (
  select
    p.oid,
    p.prosecdef,
    pg_get_functiondef(p.oid) as def
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'guard_profiles_company_id'
),
fn_ok as (
  select exists (
    select 1
    from fn
    where prosecdef
      and def like '%auth.role()%'
      and def like '%companies%'
      and def like '%owner_id = auth.uid()%'
      and def like '%company_members%'
      and def like '%status = ''active''%'
      and def like '%employees%'
      and def like '%company_id = new.company_id%'
  ) as ok
),
expected_policies(table_name, policyname) as (
  values
    ('profiles', 'Owners update'),
    ('company_members', 'company_members_select'),
    ('audit_log', 'audit_log_select'),
    ('employee_salary_history', 'employee_salary_history_select'),
    ('compliance_snapshots', 'compliance_snapshots_select')
),
policy_gaps as (
  select e.table_name, e.policyname
  from expected_policies e
  where not exists (
    select 1
    from pg_policy p
    join pg_class c on c.oid = p.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = e.table_name
      and p.polname = e.policyname
  )
)
select
  case
    when (select ok from trigger_ok)
     and (select ok from fn_ok)
     and (select count(*) from policy_gaps) = 0
    then 'PASS'
    else 'FAIL'
  end as result,
  (select ok from trigger_ok) as trigger_present_enabled,
  (select ok from fn_ok) as function_semantic_ok,
  (select count(*) from policy_gaps) as missing_spot_check_policies;

-- 2. Missing spot-check policies (empty = good)
select table_name, policyname
from (
  with expected_policies(table_name, policyname) as (
    values
      ('profiles', 'Owners update'),
      ('company_members', 'company_members_select'),
      ('audit_log', 'audit_log_select'),
      ('employee_salary_history', 'employee_salary_history_select'),
      ('compliance_snapshots', 'compliance_snapshots_select')
  )
  select e.table_name, e.policyname
  from expected_policies e
  where not exists (
    select 1
    from pg_policy p
    join pg_class c on c.oid = p.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = e.table_name
      and p.polname = e.policyname
  )
) g
order by table_name, policyname;

-- 3. Migration history for 0028
drop table if exists pg_temp._0028_schema_migrations_check;

do $$
declare
  history_sql text := $hist$
    insert into pg_temp._0028_schema_migrations_check (version, name)
    select version, name
    from supabase_migrations.schema_migrations
    where version in ('0028')
       or version like '0028_%'
       or split_part(coalesce(name, ''), '_', 1) in ('0028')
    order by version
  $hist$;
begin
  create temp table _0028_schema_migrations_check (
    version text,
    name text
  );
  if to_regclass('supabase_migrations.schema_migrations') is null then
    insert into pg_temp._0028_schema_migrations_check (version, name)
    values ('SKIPPED', 'schema_migrations absent (hand-applied)');
  else
    execute history_sql;
  end if;
end $$;

select version, name
from pg_temp._0028_schema_migrations_check
order by version;

-- 4. Defensive: policies whose WITH CHECK mentions profiles.company_id
--    without also requiring id = auth.uid()
select
  c.relname as table_name,
  p.polname as policyname,
  pg_get_expr(p.polwithcheck, p.polrelid) as with_check,
  'INFO' as flag
from pg_policy p
join pg_class c on c.oid = p.polrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') like '%profiles%company_id%'
  and coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') not like '%auth.uid()%'
order by c.relname, p.polname;
