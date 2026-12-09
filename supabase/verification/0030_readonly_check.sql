-- Read-only. Do not apply or rerun 0030 from this file.
-- PASS means jobs table exists with RLS + one SELECT policy, and
-- claim_job / fail_job functions exist.

with checks as (
  select
    to_regclass('public.jobs') is not null as table_exists,
    coalesce(
      (
        select c.relrowsecurity
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = 'jobs'
      ),
      false
    ) as rls_enabled,
    (
      select count(*)::int
      from pg_policies
      where schemaname = 'public'
        and tablename = 'jobs'
        and cmd = 'SELECT'
    ) as select_policy_count,
    exists (
      select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'claim_job'
        and pg_get_function_identity_arguments(p.oid) in ('text', 'p_worker_id text')
    ) as claim_job_exists,
    exists (
      select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'fail_job'
        and pg_get_function_identity_arguments(p.oid) in (
          'uuid, text',
          'p_job_id uuid, p_error text'
        )
    ) as fail_job_exists
)
select
  case
    when table_exists
     and rls_enabled
     and select_policy_count = 1
     and claim_job_exists
     and fail_job_exists
    then 'PASS'
    else 'FAIL'
  end as result,
  table_exists,
  rls_enabled,
  select_policy_count,
  claim_job_exists,
  fail_job_exists
from checks;
