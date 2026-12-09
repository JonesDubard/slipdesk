-- ============================================================================
-- SlipDesk — profiles.company_id escalation guard (0028)
-- ----------------------------------------------------------------------------
-- public.payments resolves company via profiles.company_id for some policies.
-- "Owners update" on profiles had no WITH CHECK on company_id, so any signed-in
-- user could set company_id to an arbitrary UUID and read another tenant's
-- billing. This trigger allows only null / no-op / ownership / active
-- membership / employee linkage. Service role bypasses for ops paths.
--
-- Rollback: supabase/rollback/0028_profiles_company_id_guard_down.sql
-- ============================================================================

begin;

create or replace function public.guard_profiles_company_id()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  jwt_role text;
begin
  -- Service role bypasses the guard. Legitimate ops paths
  -- (bootstrap-server, activate-invite, employee-portal) run as service
  -- role and should not be blocked by this trigger.
  begin
    jwt_role := auth.role();
  exception when others then
    jwt_role := null;
  end;

  if jwt_role = 'service_role' then
    return new;
  end if;

  -- INSERT path: allow null (portal signup flow) — otherwise apply checks
  if tg_op = 'INSERT' then
    if new.company_id is null then
      return new;
    end if;
  end if;

  -- UPDATE path: allow no-op and null-out
  if tg_op = 'UPDATE' then
    if new.company_id is not distinct from old.company_id then
      return new;
    end if;
    if new.company_id is null then
      return new;
    end if;
  end if;

  -- Semantic check: allow only if user owns the company, is an active
  -- member of it, or is a linked employee in it.
  if exists (
       select 1 from public.companies
       where id = new.company_id and owner_id = auth.uid()
     )
     or exists (
       select 1 from public.company_members
       where company_id = new.company_id
         and user_id = auth.uid()
         and status = 'active'
     )
     or exists (
       select 1 from public.employees
       where user_id = auth.uid()
         and company_id = new.company_id
     )
  then
    return new;
  end if;

  raise exception
    'profiles.company_id must be null, or a company you own or belong to'
    using errcode = '42501';
end;
$$;

comment on function public.guard_profiles_company_id() is
  'Prevents client-side profiles.company_id escalation. Allows null, no-op,
   ownership, active membership, employee linkage. Service role bypasses.';

drop trigger if exists trg_guard_profiles_company_id on public.profiles;
create trigger trg_guard_profiles_company_id
  before insert or update on public.profiles
  for each row execute function public.guard_profiles_company_id();

commit;
