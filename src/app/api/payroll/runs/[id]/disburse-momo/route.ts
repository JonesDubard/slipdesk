import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveAppCompanyAccess } from "@/lib/auth/resolve-app-company";
import {
  canFinalizePayroll,
  type PayRunStatus,
} from "@/lib/payroll/resolve-payroll-access";
import { assertNotDemoCompany } from "@/lib/demo/assert-not-demo";
import { enqueueJob } from "@/lib/jobs/queue";

type RouteCtx = { params: Promise<{ id: string }> };

/**
 * POST /api/payroll/runs/[id]/disburse-momo
 * Body: { environment?: "sandbox" | "production" }
 * Enqueues momo_process_batch for approved pay runs.
 */
export async function POST(req: NextRequest, ctx: RouteCtx) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const access = await resolveAppCompanyAccess(user.id, supabase);
  if (!access || !canFinalizePayroll(access.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const blocked = await assertNotDemoCompany(access.admin, access.companyId);
  if (blocked) return blocked;

  const body = await req.json().catch(() => ({}));
  const environment =
    String(body.environment ?? "sandbox").trim().toLowerCase() === "production"
      ? "production"
      : "sandbox";

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = access.admin as any;
  const { data: run, error: runErr } = await db
    .from("pay_runs")
    .select("id, status, company_id")
    .eq("id", id)
    .eq("company_id", access.companyId)
    .maybeSingle();

  if (runErr) {
    return NextResponse.json({ error: runErr.message }, { status: 400 });
  }
  if (!run) {
    return NextResponse.json({ error: "Pay run not found" }, { status: 404 });
  }
  if ((run.status as PayRunStatus) !== "approved") {
    return NextResponse.json(
      { error: "Pay run must be approved before MoMo disbursement" },
      { status: 409 },
    );
  }

  const { data: creds, error: credErr } = await db
    .from("company_momo_credentials")
    .select("id")
    .eq("company_id", access.companyId)
    .eq("environment", environment)
    .maybeSingle();

  if (credErr) {
    return NextResponse.json({ error: credErr.message }, { status: 400 });
  }
  if (!creds) {
    return NextResponse.json(
      {
        error: `MoMo credentials not configured for ${environment}. Save them in Settings → Integrations.`,
      },
      { status: 400 },
    );
  }

  try {
    const job = await enqueueJob(access.companyId, "momo_process_batch", {
      payRunId: id,
      environment,
      requestedBy: user.id,
    });
    return NextResponse.json({ status: "queued", jobId: job.id });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to enqueue MoMo disbursement";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
