-- ============================================================================
-- SlipDesk — Schedule async job worker cron (0032)
-- ----------------------------------------------------------------------------
-- Invokes GET/POST /api/_jobs/worker every 5 minutes via pg_cron + pg_net.
-- Requires Vault secrets (create in Dashboard → Project Settings → Vault):
--   project_url  — e.g. https://your-app.vercel.app  (no trailing slash)
--   cron_secret  — same value as CRON_SECRET in the Vercel env
-- ============================================================================

begin;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Idempotent: unschedule prior job with the same name if present.
do $$
declare
  job_id bigint;
begin
  select j.jobid into job_id
  from cron.job j
  where j.jobname = 'invoke-worker-every-5-minutes'
  limit 1;

  if job_id is not null then
    perform cron.unschedule(job_id);
  end if;
end $$;

select cron.schedule(
  'invoke-worker-every-5-minutes',
  '*/5 * * * *',
  $$
  select
    net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/api/_jobs/worker',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
      ),
      body := '{}'::jsonb
    ) as request_id;
  $$
);

commit;
