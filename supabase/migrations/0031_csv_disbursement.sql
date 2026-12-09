-- ============================================================================
-- SlipDesk — CSV payout export soft state (0031)
-- ----------------------------------------------------------------------------
-- Tracks last MoMo/Orange portal CSV export on a pay run. Files are never
-- stored; only timestamp + metadata for the Manual Disbursement Checklist.
-- See docs/csv-disbursement-design.md
-- ============================================================================

begin;

alter table public.pay_runs
  add column if not exists disbursement_exported_at timestamptz,
  add column if not exists disbursement_export_meta jsonb not null default '{}'::jsonb;

comment on column public.pay_runs.disbursement_exported_at is
  'Last successful MoMo/Orange portal CSV export timestamp (Phase 1 disbursement).';
comment on column public.pay_runs.disbursement_export_meta is
  'Last export snapshot: provider, line_count, excluded_count, totals, file_name, exported_by.';

commit;
