drop index if exists public.pay_run_lines_momo_reference_id_uidx;

alter table public.pay_run_lines
  drop constraint if exists pay_run_lines_momo_status_check;

alter table public.pay_run_lines
  drop column if exists momo_error,
  drop column if exists momo_status,
  drop column if exists momo_reference_id;
