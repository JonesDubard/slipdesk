-- Persist when a pay run was approved (pairs with existing approved_by).
alter table public.pay_runs
  add column if not exists approved_at timestamptz;
