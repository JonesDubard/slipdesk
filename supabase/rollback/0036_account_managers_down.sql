begin;

drop policy if exists companies_select_account_manager on public.companies;

drop policy if exists account_managers_delete on public.account_managers;
drop policy if exists account_managers_update on public.account_managers;
drop policy if exists account_managers_insert on public.account_managers;
drop policy if exists account_managers_select on public.account_managers;

drop function if exists public.is_platform_admin();

-- Restore baseline handle_new_user (always creates a company).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
as $$
begin
  insert into public.companies (owner_id, name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'company_name', ''),
    coalesce(new.email, '')
  );
  return new;
end;
$$;

drop index if exists public.companies_account_manager_id_idx;

alter table public.companies
  drop column if exists account_manager_id;

drop index if exists public.account_managers_email_idx;
drop table if exists public.account_managers;

commit;
