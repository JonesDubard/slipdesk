-- Restores pre-0028 state: no profiles.company_id guard.
-- Kept outside supabase/migrations so a migration runner does not apply it forward.

drop trigger if exists trg_guard_profiles_company_id on public.profiles;
drop function if exists public.guard_profiles_company_id();
