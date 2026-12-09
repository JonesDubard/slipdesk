-- Read-only. Do not apply or rerun 0029 from this file.
-- PASS means my_company_id() fails closed: the final fallback after the
-- allowed_ids blocks returns null, not profile_id.

-- 1. PASS / FAIL
with fn as (
  select p.prosrc as src
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'my_company_id'
    and pg_get_function_identity_arguments(p.oid) = ''
),
normalized as (
  select
    exists (select 1 from fn) as exists_fn,
    -- Collapse whitespace for stable substring checks
    regexp_replace(coalesce((select src from fn), ''), '\s+', ' ', 'g') as src_flat
),
checks as (
  select
    exists_fn,
    src_flat,
    -- Final fallback must be return null (fail closed), not return profile_id
    src_flat ~* 'CHANGED: was `return profile_id;` — now fails closed'
      or src_flat ~* 'A profile\.company_id without ownership or membership is not authorized'
      as has_fail_closed_comment,
    -- Must not have bare final fallback: after the >1 block, return profile_id then end
    -- Allow return profile_id inside the allowed_ids > 1 branch only.
    -- Detect unsafe pattern: last return before end is return profile_id
    (
      src_flat !~* 'return profile_id;\s*end;'
      or (
        -- If return profile_id; end; appears, it must only be inside the >1 branch
        -- Safer: require final sequence is return null; end;
        src_flat ~* 'return null;\s*end;\s*\$\$'
        or src_flat ~* 'return null;\s*end;'
      )
    ) as final_is_null,
    -- Explicitly reject the old unsafe ending (return profile_id right before end)
    src_flat !~* 'return null;\s*end;\s*\$\$'
      and src_flat ~* 'return profile_id;\s*end;'
      as has_unsafe_final_fallback
  from normalized
)
select
  case
    when exists_fn
     and final_is_null
     and not has_unsafe_final_fallback
    then 'PASS'
    else 'FAIL'
  end as result,
  exists_fn as function_exists,
  final_is_null as final_fallback_is_null,
  has_unsafe_final_fallback as unsafe_final_return_profile_id,
  has_fail_closed_comment as has_changed_comment
from checks;

-- 2. Migration history for 0029
drop table if exists pg_temp._0029_schema_migrations_check;

do $$
declare
  history_sql text := $hist$
    insert into pg_temp._0029_schema_migrations_check (version, name)
    select version, name
    from supabase_migrations.schema_migrations
    where version in ('0029')
       or version like '0029_%'
       or split_part(coalesce(name, ''), '_', 1) in ('0029')
    order by version
  $hist$;
begin
  create temp table _0029_schema_migrations_check (
    version text,
    name text
  );
  if to_regclass('supabase_migrations.schema_migrations') is null then
    insert into pg_temp._0029_schema_migrations_check (version, name)
    values ('SKIPPED', 'schema_migrations absent (hand-applied)');
  else
    execute history_sql;
  end if;
end $$;

select version, name
from pg_temp._0029_schema_migrations_check
order by version;

-- 3. Show trailing source snippet for manual inspection
select
  right(regexp_replace(p.prosrc, '\s+', ' ', 'g'), 280) as source_tail
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'my_company_id'
  and pg_get_function_identity_arguments(p.oid) = '';
