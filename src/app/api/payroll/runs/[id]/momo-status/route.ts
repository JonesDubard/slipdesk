import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveAppCompanyAccess } from "@/lib/auth/resolve-app-company";
import { canViewPayroll } from "@/lib/payroll/resolve-payroll-access";

type RouteCtx = { params: Promise<{ id: string }> };

/**
 * GET /api/payroll/runs/[id]/momo-status
 * Returns MoMo transfer fields for lines on a company-scoped pay run.
 */
export async function GET(_req: NextRequest, ctx: RouteCtx) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const access = await resolveAppCompanyAccess(user.id, supabase);
  if (!access || !canViewPayroll(access.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = access.admin as any;

  const { data: run, error: runErr } = await db
    .from("pay_runs")
    .select("id")
    .eq("id", id)
    .eq("company_id", access.companyId)
    .maybeSingle();

  if (runErr) {
    return NextResponse.json({ error: runErr.message }, { status: 400 });
  }
  if (!run) {
    return NextResponse.json({ error: "Pay run not found" }, { status: 404 });
  }

  const { data: lineRows, error: lineErr } = await db
    .from("pay_run_lines")
    .select("id, employee_id, momo_status, momo_error, momo_reference_id")
    .eq("pay_run_id", id)
    .eq("company_id", access.companyId);

  if (lineErr) {
    return NextResponse.json({ error: lineErr.message }, { status: 400 });
  }

  const lines = ((lineRows ?? []) as Array<{
    id: string;
    employee_id?: string | null;
    momo_status?: string | null;
    momo_error?: string | null;
    momo_reference_id?: string | null;
  }>).map((row) => ({
    id: row.id,
    employeeId: row.employee_id ?? null,
    momoStatus: row.momo_status ?? null,
    momoError: row.momo_error ?? null,
    momoReferenceId: row.momo_reference_id ?? null,
  }));

  return NextResponse.json({ lines });
}
