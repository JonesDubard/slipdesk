-- Partner (Account Manager) tracking: students who onboard SME clients.

begin;

-- ── Table ────────────────────────────────────────────────────────────────────

create table if not exists public.account_managers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  name text not null,
  email text not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  constraint account_managers_status_check
    check (status in ('active', 'suspended'))
);

create index if not exists account_managers_email_idx
  on public.account_managers (lower(email));

-- ── Companies FK ─────────────────────────────────────────────────────────────

alter table public.companies
  add column if not exists account_manager_id uuid
    references public.account_managers (id) on delete set null;

create index if not exists companies_account_manager_id_idx
  on public.companies (account_manager_id);

-- ── Skip company creation for partner invites ────────────────────────────────

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
as $$
begin
  if coalesce(new.raw_user_meta_data->>'role', '') = 'account_manager' then
    return new;
  end if;

  insert into public.companies (owner_id, name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'company_name', ''),
    coalesce(new.email, '')
  );
  return new;
end;
$$;

-- ── Platform admin helper (matches app isPlatformAdminRole) ──────────────────

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role in ('admin', 'super_admin')
  );
$$;

revoke all on function public.is_platform_admin() from public;
grant execute on function public.is_platform_admin() to authenticated;

-- ── RLS: account_managers ────────────────────────────────────────────────────

alter table public.account_managers enable row level security;

drop policy if exists account_managers_select on public.account_managers;
create policy account_managers_select
  on public.account_managers
  for select
  to authenticated
  using (
    user_id = auth.uid()
    or public.is_platform_admin()
  );

drop policy if exists account_managers_insert on public.account_managers;
create policy account_managers_insert
  on public.account_managers
  for insert
  to authenticated
  with check (public.is_platform_admin());

drop policy if exists account_managers_update on public.account_managers;
create policy account_managers_update
  on public.account_managers
  for update
  to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

drop policy if exists account_managers_delete on public.account_managers;
create policy account_managers_delete
  on public.account_managers
  for delete
  to authenticated
  using (public.is_platform_admin());

-- ── RLS: companies — AMs can see assigned clients ────────────────────────────

drop policy if exists companies_select_account_manager on public.companies;
create policy companies_select_account_manager
  on public.companies
  for select
  to authenticated
  using (
    account_manager_id in (
      select am.id
      from public.account_managers am
      where am.user_id = auth.uid()
    )
  );

commit;
