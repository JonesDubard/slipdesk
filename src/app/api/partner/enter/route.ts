import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveActiveAccountManager } from "@/lib/partner/resolve-account-manager";

/**
 * POST /api/partner/enter
 * Body: { companyId }
 * Sets profiles.company_id so the AM enters the client workspace as payroll_officer.
 */
export async function POST(req: NextRequest) {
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

  const body = await req.json().catch(() => ({}));
  const companyId = String(body.companyId ?? "").trim();
  if (!companyId) {
    return NextResponse.json({ error: "companyId is required" }, { status: 400 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const { data: company, error: coErr } = await admin
    .from("companies")
    .select("id, account_manager_id")
    .eq("id", companyId)
    .maybeSingle();

  if (coErr) {
    return NextResponse.json({ error: coErr.message }, { status: 400 });
  }
  if (!company || company.account_manager_id !== am.id) {
    return NextResponse.json(
      { error: "Company is not assigned to you" },
      { status: 403 },
    );
  }

  const { data: membership, error: memErr } = await admin
    .from("company_members")
    .select("id")
    .eq("company_id", companyId)
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();

  if (memErr) {
    return NextResponse.json({ error: memErr.message }, { status: 400 });
  }
  if (!membership) {
    return NextResponse.json(
      {
        error:
          "No active membership for this company. Ask a platform admin to re-assign you.",
      },
      { status: 403 },
    );
  }

  const { error: updErr } = await admin
    .from("profiles")
    .update({ company_id: companyId })
    .eq("id", user.id);

  if (updErr) {
    return NextResponse.json({ error: updErr.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true, companyId });
}
