import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPlatformAdminRole } from "@/lib/auth/platform-admin";
import {
  authCallbackRedirectUrl,
  canonicalAppOrigin,
} from "@/lib/auth/canonical-redirect";

const BONUS_RATE = 0.1;

async function requirePlatformAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  if (!isPlatformAdminRole(profile?.role)) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }

  return { user };
}

/**
 * GET /api/admin/partners
 * List account managers with clients, volume managed, and est. bonus.
 */
export async function GET() {
  const auth = await requirePlatformAdmin();
  if ("error" in auth && auth.error) return auth.error;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const { data: managers, error: mgrErr } = await admin
    .from("account_managers")
    .select("id, user_id, name, email, status, created_at")
    .order("created_at", { ascending: false });

  if (mgrErr) {
    return NextResponse.json({ error: mgrErr.message }, { status: 400 });
  }

  const rows = (managers ?? []) as Array<{
    id: string;
    user_id: string;
    name: string;
    email: string;
    status: string;
    created_at: string;
  }>;

  const { data: companies } = await admin
    .from("companies")
    .select("id, account_manager_id")
    .not("account_manager_id", "is", null);

  const companiesByAm = new Map<string, string[]>();
  for (const c of (companies ?? []) as Array<{
    id: string;
    account_manager_id: string | null;
  }>) {
    if (!c.account_manager_id) continue;
    const list = companiesByAm.get(c.account_manager_id) ?? [];
    list.push(c.id);
    companiesByAm.set(c.account_manager_id, list);
  }

  const allCompanyIds = [...new Set((companies ?? []).map((c: { id: string }) => c.id))];

  const volumeByCompany = new Map<string, number>();
  const revenueByCompany = new Map<string, number>();

  if (allCompanyIds.length) {
    const { data: payRuns } = await admin
      .from("pay_runs")
      .select("company_id, total_gross")
      .in("company_id", allCompanyIds);

    for (const pr of (payRuns ?? []) as Array<{
      company_id: string;
      total_gross?: number | null;
    }>) {
      const prev = volumeByCompany.get(pr.company_id) ?? 0;
      volumeByCompany.set(pr.company_id, prev + Number(pr.total_gross ?? 0));
    }

    const { data: payments } = await admin
      .from("payments")
      .select("company_id, amount")
      .in("company_id", allCompanyIds)
      .eq("status", "confirmed");

    for (const p of (payments ?? []) as Array<{
      company_id: string;
      amount?: number | null;
    }>) {
      const prev = revenueByCompany.get(p.company_id) ?? 0;
      revenueByCompany.set(p.company_id, prev + Number(p.amount ?? 0));
    }
  }

  const partners = rows.map((am) => {
    const clientIds = companiesByAm.get(am.id) ?? [];
    let volumeManaged = 0;
    let confirmedRevenue = 0;
    for (const cid of clientIds) {
      volumeManaged += volumeByCompany.get(cid) ?? 0;
      confirmedRevenue += revenueByCompany.get(cid) ?? 0;
    }
    const estBonus = Math.round(confirmedRevenue * BONUS_RATE * 100) / 100;
    return {
      id: am.id,
      userId: am.user_id,
      name: am.name,
      email: am.email,
      status: am.status,
      createdAt: am.created_at,
      clientsCount: clientIds.length,
      volumeManaged: Math.round(volumeManaged * 100) / 100,
      estBonus,
    };
  });

  const summary = {
    totalManagers: partners.length,
    totalClients: partners.reduce((s, p) => s + p.clientsCount, 0),
    totalEstPayout: Math.round(partners.reduce((s, p) => s + p.estBonus, 0) * 100) / 100,
  };

  return NextResponse.json({ partners, summary });
}

/**
 * POST /api/admin/partners
 * Invite a new account manager (auth invite + account_managers row).
 */
export async function POST(req: NextRequest) {
  const auth = await requirePlatformAdmin();
  if ("error" in auth && auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const name = String(body.name ?? "").trim();
  const email = String(body.email ?? "").trim().toLowerCase();

  if (!name || !email) {
    return NextResponse.json(
      { error: "name and email are required" },
      { status: 400 },
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const { data: existingAm } = await admin
    .from("account_managers")
    .select("id")
    .eq("email", email)
    .maybeSingle();

  if (existingAm) {
    return NextResponse.json(
      { error: "An account manager with this email already exists", code: "EXISTS" },
      { status: 409 },
    );
  }

  const origin =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");
  const redirectTo = authCallbackRedirectUrl({
    origin: canonicalAppOrigin({
      origin,
      configuredAppUrl: process.env.NEXT_PUBLIC_APP_URL,
    }),
    configuredAppUrl: process.env.NEXT_PUBLIC_APP_URL,
  });

  let userId: string | null = null;
  let inviteSent = true;

  const { data: invited, error: inviteErr } = await admin.auth.admin.inviteUserByEmail(
    email,
    {
      data: { role: "account_manager", full_name: name },
      redirectTo,
    },
  );

  if (inviteErr) {
    const msg = String(inviteErr.message ?? "").toLowerCase();
    const alreadyExists =
      msg.includes("already") ||
      msg.includes("registered") ||
      msg.includes("exists") ||
      inviteErr.status === 422;

    inviteSent = false;

    if (alreadyExists) {
      // Look up existing auth user by email (paginated list; fine for ops scale).
      const { data: listed, error: listErr } = await admin.auth.admin.listUsers({
        page: 1,
        perPage: 200,
      });
      if (listErr) {
        return NextResponse.json(
          { error: "User exists but could not be looked up" },
          { status: 400 },
        );
      }
      const match = (listed?.users ?? []).find(
        (u: { email?: string | null }) =>
          (u.email ?? "").trim().toLowerCase() === email,
      );
      if (!match?.id) {
        return NextResponse.json(
          {
            error:
              "A user with this email already exists, but could not be linked. Ask them to sign in once, then retry.",
            code: "USER_EXISTS_UNLINKED",
          },
          { status: 409 },
        );
      }
      userId = match.id;
    } else {
      // Local/CI stacks often exclude SMTP (mailpit). Fall back to a confirmed
      // auth user so Partner invites still work without outbound email.
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: { role: "account_manager", full_name: name },
      });
      if (createErr || !created?.user?.id) {
        return NextResponse.json(
          {
            error:
              createErr?.message ||
              inviteErr.message ||
              "Failed to send invite",
          },
          { status: 400 },
        );
      }
      userId = created.user.id;
    }
  } else {
    userId = invited?.user?.id ?? null;
  }

  if (!userId) {
    return NextResponse.json(
      { error: "Invite did not return a user id" },
      { status: 500 },
    );
  }

  const { data: row, error: insertErr } = await admin
    .from("account_managers")
    .insert({
      user_id: userId,
      name,
      email,
      status: "active",
    })
    .select("id, user_id, name, email, status, created_at")
    .single();

  if (insertErr) {
    if (String(insertErr.message ?? "").includes("duplicate") || insertErr.code === "23505") {
      return NextResponse.json(
        { error: "This user is already an account manager", code: "EXISTS" },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: insertErr.message }, { status: 400 });
  }

  return NextResponse.json({
    partner: {
      id: row.id,
      userId: row.user_id,
      name: row.name,
      email: row.email,
      status: row.status,
      createdAt: row.created_at,
      clientsCount: 0,
      volumeManaged: 0,
      estBonus: 0,
    },
    inviteSent,
  });
}
