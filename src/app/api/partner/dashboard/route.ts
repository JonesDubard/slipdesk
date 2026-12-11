import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveActiveAccountManager } from "@/lib/partner/resolve-account-manager";

const BONUS_RATE = 0.1;

/**
 * GET /api/partner/dashboard
 * Account Manager client list + summary metrics.
 */
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const am = await resolveActiveAccountManager(user.id);
  if (!am) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const { data: companies, error: coErr } = await admin
    .from("companies")
    .select("id, name, email")
    .eq("account_manager_id", am.id)
    .order("name");

  if (coErr) {
    return NextResponse.json({ error: coErr.message }, { status: 400 });
  }

  const companyRows = (companies ?? []) as Array<{
    id: string;
    name: string;
    email: string | null;
  }>;
  const companyIds = companyRows.map((c) => c.id);

  const employeeCountByCompany = new Map<string, number>();
  const volumeByCompany = new Map<string, number>();
  const lastPayrollByCompany = new Map<string, string | null>();
  let confirmedRevenue = 0;

  if (companyIds.length) {
    const { data: emps } = await admin
      .from("employees")
      .select("company_id")
      .in("company_id", companyIds)
      .eq("is_archived", false);

    for (const e of (emps ?? []) as Array<{ company_id: string }>) {
      employeeCountByCompany.set(
        e.company_id,
        (employeeCountByCompany.get(e.company_id) ?? 0) + 1,
      );
    }

    const { data: payRuns } = await admin
      .from("pay_runs")
      .select("company_id, total_gross, pay_date")
      .in("company_id", companyIds);

    for (const pr of (payRuns ?? []) as Array<{
      company_id: string;
      total_gross?: number | null;
      pay_date?: string | null;
    }>) {
      volumeByCompany.set(
        pr.company_id,
        (volumeByCompany.get(pr.company_id) ?? 0) + Number(pr.total_gross ?? 0),
      );
      const d = pr.pay_date ? String(pr.pay_date).slice(0, 10) : null;
      if (!d) continue;
      const prev = lastPayrollByCompany.get(pr.company_id);
      if (!prev || d > prev) lastPayrollByCompany.set(pr.company_id, d);
    }

    const { data: payments } = await admin
      .from("payments")
      .select("company_id, amount")
      .in("company_id", companyIds)
      .eq("status", "confirmed");

    for (const p of (payments ?? []) as Array<{ amount?: number | null }>) {
      confirmedRevenue += Number(p.amount ?? 0);
    }
  }

  const mapped = companyRows.map((c) => {
    const employeeCount = employeeCountByCompany.get(c.id) ?? 0;
    const volumeManaged =
      Math.round((volumeByCompany.get(c.id) ?? 0) * 100) / 100;
    return {
      id: c.id,
      name: c.name,
      email: c.email,
      employeeCount,
      lastPayrollDate: lastPayrollByCompany.get(c.id) ?? null,
      volumeManaged,
    };
  });

  const totalEmployees = mapped.reduce((s, c) => s + c.employeeCount, 0);
  const totalVolume =
    Math.round(mapped.reduce((s, c) => s + c.volumeManaged, 0) * 100) / 100;
  const estBonus = Math.round(confirmedRevenue * BONUS_RATE * 100) / 100;

  return NextResponse.json({
    companies: mapped,
    summary: {
      totalClients: mapped.length,
      totalEmployees,
      totalVolume,
      estBonus,
    },
  });
}
