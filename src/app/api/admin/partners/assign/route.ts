import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPlatformAdminRole } from "@/lib/auth/platform-admin";

async function clearMemberIfActiveCompany(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  userId: string,
  companyId: string,
) {
  await admin
    .from("company_members")
    .delete()
    .eq("company_id", companyId)
    .eq("user_id", userId);

  const { data: profile } = await admin
    .from("profiles")
    .select("company_id")
    .eq("id", userId)
    .maybeSingle();

  if (profile?.company_id === companyId) {
    await admin.from("profiles").update({ company_id: null }).eq("id", userId);
  }
}

/**
 * PATCH /api/admin/partners/assign
 * Body: { companyId, accountManagerId: string | null }
 * Also upserts/deletes company_members as payroll_officer for workspace access.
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
    rawAm == null || rawAm === "" ? null : String(rawAm).trim();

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
  if (!company) {
    return NextResponse.json({ error: "Company not found" }, { status: 404 });
  }

  const priorAmId = (company.account_manager_id as string | null) ?? null;

  let priorAmUserId: string | null = null;
  if (priorAmId) {
    const { data: priorAm } = await admin
      .from("account_managers")
      .select("user_id")
      .eq("id", priorAmId)
      .maybeSingle();
    priorAmUserId = priorAm?.user_id ?? null;
  }

  let nextAm: {
    id: string;
    user_id: string;
    name: string;
    email: string;
  } | null = null;

  if (accountManagerId) {
    const { data: am, error: amErr } = await admin
      .from("account_managers")
      .select("id, user_id, name, email")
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
    nextAm = am;
  }

  const { error: updErr } = await admin
    .from("companies")
    .update({ account_manager_id: accountManagerId })
    .eq("id", companyId);

  if (updErr) {
    return NextResponse.json({ error: updErr.message }, { status: 400 });
  }

  if (nextAm) {
    // Drop stale pending invites for this email so the unique email index cannot block us.
    await admin
      .from("company_members")
      .delete()
      .eq("company_id", companyId)
      .is("user_id", null)
      .ilike("invited_email", nextAm.email);

    const { data: existingMember } = await admin
      .from("company_members")
      .select("id")
      .eq("company_id", companyId)
      .eq("user_id", nextAm.user_id)
      .maybeSingle();

    const memberPayload = {
      company_id: companyId,
      user_id: nextAm.user_id,
      role: "payroll_officer",
      status: "active",
      invited_email: nextAm.email,
      invited_name: nextAm.name,
      accepted_at: new Date().toISOString(),
    };

    const { error: memberErr } = existingMember
      ? await admin
          .from("company_members")
          .update(memberPayload)
          .eq("id", existingMember.id)
      : await admin.from("company_members").insert(memberPayload);

    if (memberErr) {
      return NextResponse.json({ error: memberErr.message }, { status: 400 });
    }

    if (priorAmUserId && priorAmUserId !== nextAm.user_id) {
      await clearMemberIfActiveCompany(admin, priorAmUserId, companyId);
    }
  } else if (priorAmUserId) {
    await clearMemberIfActiveCompany(admin, priorAmUserId, companyId);
  }

  return NextResponse.json({
    success: true,
    companyId,
    accountManagerId,
  });
}
