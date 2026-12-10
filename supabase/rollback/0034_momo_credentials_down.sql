drop policy if exists company_momo_credentials_delete on public.company_momo_credentials;
drop policy if exists company_momo_credentials_update on public.company_momo_credentials;
drop policy if exists company_momo_credentials_insert on public.company_momo_credentials;
drop policy if exists company_momo_credentials_select on public.company_momo_credentials;

drop function if exists public.can_manage_momo_credentials(uuid);

drop trigger if exists company_momo_credentials_updated_at on public.company_momo_credentials;

drop table if exists public.company_momo_credentials;
