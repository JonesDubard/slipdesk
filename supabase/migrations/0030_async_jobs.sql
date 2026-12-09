-- ============================================================================
-- SlipDesk — Async jobs queue (0030)
-- ----------------------------------------------------------------------------
-- Postgres-native background job table with FOR UPDATE SKIP LOCKED claim.
-- Used for PDF generation, email blasts, MoMo disbursement retries, etc.
-- Client roles may SELECT their company's jobs; enqueue/claim/complete/fail
-- run via service role (no client INSERT/UPDATE/DELETE policies).
-- ============================================================================

begin;

create table public.jobs (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  type         text not null,
  payload      jsonb not null default '{}'::jsonb,
  status       text not null default 'pending'
                 check (status in ('pending', 'processing', 'completed', 'failed')),
  attempts     int not null default 0,
  max_attempts int not null default 3,
  run_at       timestamptz not null default now(),
  locked_at    timestamptz,
  locked_by    text,
  last_error   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index idx_jobs_pending on public.jobs (run_at) where status = 'pending';

alter table public.jobs enable row level security;

create policy jobs_select on public.jobs
  for select
  using (
    public.is_company_staff() and company_id = public.my_company_id()
  );

grant select on public.jobs to authenticated;

create trigger jobs_updated_at
  before update on public.jobs
  for each row
  execute function public.set_updated_at();

create or replace function public.claim_job(p_worker_id text)
returns public.jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed_job public.jobs;
begin
  select * into claimed_job
  from public.jobs
  where status = 'pending'
    and run_at <= now()
  order by run_at asc
  limit 1
  for update skip locked;

  if found then
    update public.jobs
    set status = 'processing',
        attempts = attempts + 1,
        locked_at = now(),
        locked_by = p_worker_id,
        updated_at = now()
    where id = claimed_job.id;

    claimed_job.status := 'processing';
    claimed_job.attempts := claimed_job.attempts + 1;
    return claimed_job;
  end if;

  return null;
end;
$$;

create or replace function public.complete_job(p_job_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.jobs
  set status = 'completed',
      updated_at = now(),
      locked_at = null,
      locked_by = null
  where id = p_job_id;
end;
$$;

create or replace function public.fail_job(p_job_id uuid, p_error text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.jobs
  set
    status = case when attempts >= max_attempts then 'failed' else 'pending' end,
    last_error = p_error,
    locked_at = null,
    locked_by = null,
    run_at = case
      when attempts >= max_attempts then run_at
      else now() + (interval '1 minute' * (attempts * attempts))
    end,
    updated_at = now()
  where id = p_job_id;
end;
$$;

grant execute on function public.claim_job(text) to service_role;
grant execute on function public.complete_job(uuid) to service_role;
grant execute on function public.fail_job(uuid, text) to service_role;

commit;
