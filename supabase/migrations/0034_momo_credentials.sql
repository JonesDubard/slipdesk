-- Per-company MTN MoMo ONE API credentials (sandbox + production slots).

create table if not exists public.company_momo_credentials (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  environment text not null default 'sandbox'
    check (environment in ('sandbox', 'production')),
  user_id text not null,
  credential_token text not null,
  subscription_key text not null,
  target_environment text not null default 'mtnliberia',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, environment)
);

create index if not exists company_momo_credentials_company_id_idx
  on public.company_momo_credentials (company_id);

create trigger company_momo_credentials_updated_at
  before update on public.company_momo_credentials
  for each row execute function public.set_updated_at();

alter table public.company_momo_credentials enable row level security;

-- Owner / finance / super_admin only (not bare is_company_staff — secrets).
create or replace function public.can_manage_momo_credentials(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    p_company_id = public.my_company_id()
    and (
      exists (
        select 1 from public.companies c
        where c.id = p_company_id
          and c.owner_id = auth.uid()
      )
      or exists (
        select 1 from public.company_members m
        where m.user_id = auth.uid()
          and m.company_id = p_company_id
          and m.status = 'active'
          and m.role in ('company_owner', 'finance_manager', 'super_admin')
      )
    );
$$;

revoke all on function public.can_manage_momo_credentials(uuid) from public;
grant execute on function public.can_manage_momo_credentials(uuid) to authenticated;

create policy company_momo_credentials_select
  on public.company_momo_credentials
  for select
  using (public.can_manage_momo_credentials(company_id));

create policy company_momo_credentials_insert
  on public.company_momo_credentials
  for insert
  with check (public.can_manage_momo_credentials(company_id));

create policy company_momo_credentials_update
  on public.company_momo_credentials
  for update
  using (public.can_manage_momo_credentials(company_id))
  with check (public.can_manage_momo_credentials(company_id));

create policy company_momo_credentials_delete
  on public.company_momo_credentials
  for delete
  using (public.can_manage_momo_credentials(company_id));
