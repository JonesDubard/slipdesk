export type JobStatus = "pending" | "processing" | "completed" | "failed";

export interface JobRow {
  id: string;
  company_id: string;
  type: string;
  payload: unknown;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  run_at: string;
  locked_at: string | null;
  locked_by: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}
