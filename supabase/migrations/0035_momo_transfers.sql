-- Track MTN MoMo API transfer status per pay run line.

alter table public.pay_run_lines
  add column if not exists momo_reference_id uuid,
  add column if not exists momo_status text not null default 'pending',
  add column if not exists momo_error text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'pay_run_lines_momo_status_check'
  ) then
    alter table public.pay_run_lines
      add constraint pay_run_lines_momo_status_check
      check (momo_status in ('pending', 'processing', 'successful', 'failed'));
  end if;
end $$;

create unique index if not exists pay_run_lines_momo_reference_id_uidx
  on public.pay_run_lines (momo_reference_id)
  where momo_reference_id is not null;
