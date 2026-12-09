import { createAdminClient } from "@/lib/supabase/admin";
import type { JobRow } from "./types";

/** Escape hatch — Database types omit Relationships required by supabase-js 2.98. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySupabase = any;

export async function enqueueJob(
  companyId: string,
  type: string,
  payload: unknown,
): Promise<JobRow> {
  const admin = createAdminClient() as AnySupabase;
  const { data, error } = await admin
    .from("jobs")
    .insert({
      company_id: companyId,
      type,
      payload,
    })
    .select()
    .single();
  if (error) throw error;
  return data as JobRow;
}

export async function claimJob(workerId: string): Promise<JobRow | null> {
  const admin = createAdminClient() as AnySupabase;
  const { data, error } = await admin.rpc("claim_job", {
    p_worker_id: workerId,
  });
  if (error) throw error;
  // PostgREST maps SQL NULL composite returns to `{ id: null, ... }` (truthy).
  // Treat a missing id as "no job claimed".
  const row = data as JobRow | null;
  if (!row || !row.id) return null;
  return row;
}

export async function completeJob(jobId: string): Promise<void> {
  const admin = createAdminClient() as AnySupabase;
  const { error } = await admin.rpc("complete_job", { p_job_id: jobId });
  if (error) throw error;
}

export async function failJob(jobId: string, errorMsg: string): Promise<void> {
  const admin = createAdminClient() as AnySupabase;
  const { error } = await admin.rpc("fail_job", {
    p_job_id: jobId,
    p_error: errorMsg,
  });
  if (error) throw error;
}
