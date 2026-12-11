import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPlatformAdminRole } from "@/lib/auth/platform-admin";

/**
 * GET /api/admin/overview
 * Cross-tenant SaaS metrics for platform admins (excludes demo companies).
 */
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  if (!isPlatformAdminRole(profile?.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const { data: companyRows, error: coErr } = await admin
    .from("companies")
    .select("id, name, subscription_tier, subscription_status, is_demo")
    .order("name");

  if (coErr) {
    return NextResponse.json({ error: coErr.message }, { status: 400 });
  }

  const allCompanies = (companyRows ?? []) as Array<{
    id: string;
    name: string;
    subscription_tier?: string | null;
    subscription_status?: string | null;
    is_demo?: boolean | null;
  }>;

  const liveCompanies = allCompanies.filter((c) => !c.is_demo);
  const liveIds = liveCompanies.map((c) => c.id);

  const employeeCountByCompany = new Map<string, number>();
  let totalEmployees = 0;
  let totalPayrollVolume = 0;
  let totalRevenue = 0;
  let pendingPaymentsCount = 0;

  if (liveIds.length) {
    const { data: emps } = await admin
      .from("employees")
      .select("company_id")
      .in("company_id", liveIds)
      .eq("is_archived", false);

    for (const e of (emps ?? []) as Array<{ company_id: string }>) {
      employeeCountByCompany.set(
        e.company_id,
        (employeeCountByCompany.get(e.company_id) ?? 0) + 1,
      );
      totalEmployees += 1;
    }

    const { data: payRuns } = await admin
      .from("pay_runs")
      .select("company_id, total_gross")
      .in("company_id", liveIds);

    for (const pr of (payRuns ?? []) as Array<{
      total_gross?: number | null;
    }>) {
      totalPayrollVolume += Number(pr.total_gross ?? 0);
    }

    const { data: payments } = await admin
      .from("payments")
      .select("company_id, amount, status")
      .in("company_id", liveIds);

    for (const p of (payments ?? []) as Array<{
      amount?: number | null;
      status?: string | null;
    }>) {
      if (p.status === "confirmed") {
        totalRevenue += Number(p.amount ?? 0);
      } else if (p.status === "pending") {
        pendingPaymentsCount += 1;
      }
    }
  }

  const companies = liveCompanies.map((c) => ({
    id: c.id,
    name: c.name,
    subscriptionTier: c.subscription_tier ?? null,
    subscriptionStatus: c.subscription_status ?? null,
    employeeCount: employeeCountByCompany.get(c.id) ?? 0,
  }));

  return NextResponse.json({
    metrics: {
      totalRevenue: Math.round(totalRevenue * 100) / 100,
      totalCompanies: liveCompanies.length,
      totalEmployees,
      totalPayrollVolume: Math.round(totalPayrollVolume * 100) / 100,
      pendingPaymentsCount,
    },
    companies,
  });
}
