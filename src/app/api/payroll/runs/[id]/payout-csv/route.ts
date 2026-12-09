import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveAppCompanyAccess } from "@/lib/auth/resolve-app-company";
import { assertNotDemoCompany } from "@/lib/demo/assert-not-demo";
import { logAuditServer } from "@/lib/audit-server";
import {
  canFinalizePayroll,
  FINALIZED_PAY_RUN_STATUSES,
  type PayRunStatus,
} from "@/lib/payroll/resolve-payroll-access";
import { parseDraftPayload } from "@/lib/payroll/draft-persistence";
import { FINALIZED_EMPLOYEE_SELECT } from "@/lib/payroll/map-finalized-line";
import {
  generatePayoutCSV,
  type PayoutCsvLineInput,
  type PayoutProvider,
} from "@/lib/payroll/payout-csv";

type RouteCtx = { params: Promise<{ id: string }> };

const PROVIDERS = new Set<PayoutProvider>(["mtn_momo", "orange_money"]);

/**
 * GET /api/payroll/runs/[id]/payout-csv?provider=mtn_momo|orange_money
 * Streams a portal-ready payout CSV. Never writes the file to disk/storage.
 */
export async function GET(req: NextRequest, ctx: RouteCtx) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const access = await resolveAppCompanyAccess(user.id, supabase);
  if (!access || !canFinalizePayroll(access.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const blocked = await assertNotDemoCompany(access.admin, access.companyId);
  if (blocked) return blocked;

  const providerRaw = req.nextUrl.searchParams.get("provider")?.trim() ?? "";
  if (!PROVIDERS.has(providerRaw as PayoutProvider)) {
    return NextResponse.json(
      { error: "provider must be mtn_momo or orange_money" },
      { status: 400 },
    );
  }
  const provider = providerRaw as PayoutProvider;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = access.admin as any;

  const { data: run, error: runErr } = await db
    .from("pay_runs")
    .select("*")
    .eq("id", id)
    .eq("company_id", access.companyId)
    .maybeSingle();

  if (runErr) return NextResponse.json({ error: runErr.message }, { status: 400 });
  if (!run) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const inputs = await loadPayoutLines(db, run);
  if (!inputs.length) {
    return NextResponse.json(
      { error: "No payroll lines available for export" },
      { status: 400 },
    );
  }

  const result = generatePayoutCSV(id, provider, inputs);

  const skippedInvalid = result.excluded.filter((e) => e.reason === "invalid_phone").length;
  const meta = {
    provider,
    line_count: result.totals.count,
    excluded_count: result.excluded.length,
    skipped_invalid_phone: skippedInvalid,
    total_amount: Object.values(result.totals.amountByCurrency).reduce((a, b) => a + b, 0),
    currency_breakdown: result.totals.amountByCurrency,
    exported_by: user.id,
    file_name: result.fileName,
    excluded: result.excluded,
  };

  const nowIso = new Date().toISOString();
  const { error: updErr } = await db
    .from("pay_runs")
    .update({
      disbursement_exported_at: nowIso,
      disbursement_export_meta: meta,
      updated_at: nowIso,
    })
    .eq("id", id)
    .eq("company_id", access.companyId);

  if (updErr) return NextResponse.json({ error: updErr.message }, { status: 400 });

  await logAuditServer(db, {
    companyId: access.companyId,
    action: "payroll.export_disbursement_csv",
    entityType: "pay_run",
    entityId: id,
    actorId: user.id,
    actorEmail: user.email ?? null,
    newValue: {
      provider,
      line_count: meta.line_count,
      excluded_count: meta.excluded_count,
      file_name: meta.file_name,
      total_amount: meta.total_amount,
    },
  });

  return new Response(result.csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${result.fileName}"`,
      "Cache-Control": "no-store",
      "X-Payout-Export-Meta": JSON.stringify({
        provider,
        line_count: meta.line_count,
        excluded_count: meta.excluded_count,
        skipped_invalid_phone: skippedInvalid,
        file_name: meta.file_name,
        disbursement_exported_at: nowIso,
      }),
    },
  });
}

async function loadPayoutLines(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  run: Record<string, unknown>,
): Promise<PayoutCsvLineInput[]> {
  const status = run.status as PayRunStatus;
  const payRunId = String(run.id);

  if (FINALIZED_PAY_RUN_STATUSES.includes(status)) {
    const { data: lineRows } = await db
      .from("pay_run_lines")
      .select("*")
      .eq("pay_run_id", payRunId)
      .order("full_name");

    const empIds = (lineRows ?? [])
      .map((l: { employee_id?: string }) => l.employee_id)
      .filter(Boolean) as string[];

    const empById = await loadEmployees(db, empIds);

    return (lineRows ?? []).map((l: Record<string, unknown>) => {
      const emp = l.employee_id ? empById.get(String(l.employee_id)) : undefined;
      return {
        employeeNumber: String(l.employee_number ?? ""),
        fullName: String(l.full_name ?? ""),
        paymentMethod: String(emp?.payment_method ?? "cash"),
        momoNumber: String(emp?.momo_number ?? ""),
        phoneE164: (emp?.phone_e164 as string | null) ?? (emp?.phone as string | null) ?? null,
        netPay: Number(l.net_pay ?? 0),
        currency: String(l.currency ?? "LRD"),
      } satisfies PayoutCsvLineInput;
    });
  }

  // Approved / draft: lines live in draft_payload until finalize.
  const draft = parseDraftPayload(run.draft_payload);
  const draftLines = draft?.lines ?? [];
  if (!draftLines.length) return [];

  const empIds = draftLines
    .map((l) => String((l as { employeeId?: string }).employeeId ?? ""))
    .filter((id) => id && !id.startsWith("BULK-"));

  const empById = await loadEmployees(db, empIds);

  return draftLines.map((raw) => {
    const l = raw as {
      employeeId?: string;
      employeeNumber?: string;
      fullName?: string;
      paymentMethod?: string;
      mobileNumber?: string;
      currency?: string;
      calc?: { netPay?: number } | null;
    };
    const emp = l.employeeId ? empById.get(l.employeeId) : undefined;
    return {
      employeeNumber: String(l.employeeNumber ?? ""),
      fullName: String(l.fullName ?? ""),
      paymentMethod: String(
        emp?.payment_method ?? l.paymentMethod ?? "cash",
      ),
      momoNumber: String(emp?.momo_number ?? l.mobileNumber ?? ""),
      phoneE164: (emp?.phone_e164 as string | null) ?? (emp?.phone as string | null) ?? null,
      netPay: Number(l.calc?.netPay ?? 0),
      currency: String(l.currency ?? "LRD"),
    } satisfies PayoutCsvLineInput;
  });
}

async function loadEmployees(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  empIds: string[],
): Promise<Map<string, Record<string, unknown>>> {
  const unique = [...new Set(empIds.filter(Boolean))];
  if (!unique.length) return new Map();
  const { data: emps } = await db
    .from("employees")
    .select(FINALIZED_EMPLOYEE_SELECT)
    .in("id", unique);
  return new Map((emps ?? []).map((e: { id: string }) => [e.id, e]));
}
