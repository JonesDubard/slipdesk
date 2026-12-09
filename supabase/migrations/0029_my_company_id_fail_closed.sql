-- ============================================================================
-- SlipDesk — my_company_id() fail closed (0029)
-- ----------------------------------------------------------------------------
-- Replaces the final fallback in my_company_id(). Previously, if a user had
-- no owned companies and no active memberships, the function returned
-- profiles.company_id without verifying authorization. This allows a user to
-- read arbitrary tenant data if profiles.company_id is ever set to a victim
-- company (e.g., via direct DB manipulation or an edge-case admin path).
--
-- This migration changes the final `return profile_id;` to `return null;`.
-- Rollback: supabase/rollback/0029_my_company_id_fail_closed_down.sql
-- ============================================================================

begin;

create or replace function public.my_company_id()
returns uuid
language plpgsql
stable security definer
set search_path = public
as $$
declare
  owned_ids uuid[];
  competing_owned_ids uuid[];
  member_ids uuid[];
  allowed_ids uuid[];
  profile_id uuid;
begin
  if auth.uid() is null then
    return null;
  end if;

  select coalesce(array_agg(distinct m.company_id), array[]::uuid[])
    into member_ids
  from public.company_members m
  where m.user_id = auth.uid()
    and m.status = 'active'
    and m.company_id is not null;

  select coalesce(array_agg(owned.id), array[]::uuid[])
    into owned_ids
  from (
    select c.id
    from public.companies c
    where c.owner_id = auth.uid()
    limit 10
  ) owned;

  select p.company_id
    into profile_id
  from public.profiles p
  where p.id = auth.uid();

  if cardinality(owned_ids) >= 10 then
    return null;
  end if;

  select coalesce(array_agg(c.id), array[]::uuid[])
    into competing_owned_ids
  from public.companies c
  where c.id = any(owned_ids)
    and (
      cardinality(member_ids) = 0
      or btrim(coalesce(c.name, '')) <> ''
    );

  select coalesce(array_agg(distinct candidate.id), array[]::uuid[])
    into allowed_ids
  from (
    select unnest(competing_owned_ids) as id
    union
    select unnest(member_ids) as id
  ) candidate
  where candidate.id is not null;

  if cardinality(allowed_ids) = 1 then
    return allowed_ids[1];
  end if;

  if cardinality(allowed_ids) > 1 then
    if profile_id is not null and profile_id = any(allowed_ids) then
      return profile_id;
    end if;
    return null;
  end if;

  -- CHANGED: was `return profile_id;` — now fails closed.
  -- A profile.company_id without ownership or membership is not authorized.
  return null;
end;
$$;

commit;
