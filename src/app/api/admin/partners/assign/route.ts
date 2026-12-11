import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPlatformAdminRole } from "@/lib/auth/platform-admin";

/**
 * PATCH /api/admin/partners/assign
 * Body: { companyId, accountManagerId: string | null }
 */
export async function PATCH(req: NextRequest) {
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

  const body = await req.json().catch(() => ({}));
  const companyId = String(body.companyId ?? "").trim();
  const rawAm = body.accountManagerId;
  const accountManagerId =
    rawAm == null || rawAm === ""
      ? null
      : String(rawAm).trim();

  if (!companyId) {
    return NextResponse.json({ error: "companyId is required" }, { status: 400 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  if (accountManagerId) {
    const { data: am, error: amErr } = await admin
      .from("account_managers")
      .select("id")
      .eq("id", accountManagerId)
      .maybeSingle();
    if (amErr) {
      return NextResponse.json({ error: amErr.message }, { status: 400 });
    }
    if (!am) {
      return NextResponse.json(
        { error: "Account manager not found" },
        { status: 404 },
      );
    }
  }

  const { data: company, error: coErr } = await admin
    .from("companies")
    .select("id")
    .eq("id", companyId)
    .maybeSingle();

  if (coErr) {
    return NextResponse.json({ error: coErr.message }, { status: 400 });
  }
  if (!company) {
    return NextResponse.json({ error: "Company not found" }, { status: 404 });
  }

  const { error: updErr } = await admin
    .from("companies")
    .update({ account_manager_id: accountManagerId })
    .eq("id", companyId);

  if (updErr) {
    return NextResponse.json({ error: updErr.message }, { status: 400 });
  }

  return NextResponse.json({
    success: true,
    companyId,
    accountManagerId,
  });
}
