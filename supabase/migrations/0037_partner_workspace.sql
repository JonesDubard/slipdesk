-- Partner workspace helpers for Account Managers.

begin;

create or replace function public.is_account_manager()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.account_managers am
    where am.user_id = auth.uid()
      and am.status = 'active'
  );
$$;

revoke all on function public.is_account_manager() from public;
grant execute on function public.is_account_manager() to authenticated;

comment on function public.is_account_manager() is
  'True when the signed-in user has an active account_managers row.';

commit;
