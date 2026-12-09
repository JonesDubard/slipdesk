import { createClient } from "@/lib/supabase/server";
import { NextRequest, NextResponse } from "next/server";
import { resolveAppCompanyAccess } from "@/lib/auth/resolve-app-company";
import { payslipNotifyCallerGate } from "@/lib/payroll/notify-payslips-access";
import { assertNotDemoCompany } from "@/lib/demo/assert-not-demo";
import { enqueueJob } from "@/lib/jobs/queue";

/**
 * POST /api/payroll/email-payslips
 * Body: { payRunId: string }
 *
 * Enqueues a background job that generates PDFs and emails payslips.
 */
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const access = await resolveAppCompanyAccess(user.id, supabase);
  if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const caller = payslipNotifyCallerGate({
    companyId: access.companyId,
    role: access.role,
  });
  if (!caller.proceed) {
    return NextResponse.json({ error: caller.error }, { status: caller.status });
  }

  const blocked = await assertNotDemoCompany(access.admin, caller.companyId);
  if (blocked) return blocked;

  const body = await req.json().catch(() => ({}));
  const payRunId = String(body.payRunId ?? "").trim();
  if (!payRunId) {
    return NextResponse.json({ error: "payRunId is required" }, { status: 400 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = access.admin as any;
  const { data: run, error: runErr } = await db
    .from("pay_runs")
    .select("id, status, company_id")
    .eq("id", payRunId)
    .eq("company_id", caller.companyId)
    .maybeSingle();

  if (runErr) {
    return NextResponse.json({ error: runErr.message }, { status: 400 });
  }
  if (!run) {
    return NextResponse.json({ error: "Pay run not found" }, { status: 404 });
  }
  if (run.status !== "paid") {
    return NextResponse.json(
      { error: "Pay run must be marked paid before emailing payslips" },
      { status: 409 },
    );
  }

  try {
    const job = await enqueueJob(caller.companyId, "send_payslip_emails", {
      payRunId,
      requestedBy: user.id,
    });
    return NextResponse.json({ status: "queued", jobId: job.id });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to enqueue job";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
