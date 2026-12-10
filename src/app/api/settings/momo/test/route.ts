import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveAppCompanyAccess } from "@/lib/auth/resolve-app-company";
import { getMomoAccessToken } from "@/lib/momo/auth";
import type { Role } from "@/lib/rbac";
import type { CompanyMomoCredentialsRow } from "@/lib/supabase/types";

const CRED_ENVIRONMENTS = ["sandbox", "production"] as const;
type CredEnvironment = (typeof CRED_ENVIRONMENTS)[number];

function canManageMomo(role: Role): boolean {
  return (
    role === "company_owner" ||
    role === "finance_manager" ||
    role === "super_admin"
  );
}

function parseEnvironment(raw: unknown): CredEnvironment {
  const v = String(raw ?? "sandbox").trim().toLowerCase();
  return CRED_ENVIRONMENTS.includes(v as CredEnvironment)
    ? (v as CredEnvironment)
    : "sandbox";
}

/**
 * POST /api/settings/momo/test
 * Body: { environment?: "sandbox" | "production" }
 * Attempts a live disbursement token request against stored company credentials.
 */
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const access = await resolveAppCompanyAccess(user.id, supabase);
  if (!access) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!canManageMomo(access.role)) {
    return NextResponse.json(
      { error: "Owner or Finance Manager only" },
      { status: 403 },
    );
  }

  const body = await req.json().catch(() => ({}));
  const environment = parseEnvironment(body.environment);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = access.admin as any;
  const { data, error } = await db
    .from("company_momo_credentials")
    .select(
      "environment, user_id, credential_token, subscription_key, target_environment",
    )
    .eq("company_id", access.companyId)
    .eq("environment", environment)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (!data) {
    return NextResponse.json(
      { error: "Save MoMo credentials before testing." },
      { status: 400 },
    );
  }

  const credentials = data as Pick<
    CompanyMomoCredentialsRow,
    | "environment"
    | "user_id"
    | "credential_token"
    | "subscription_key"
    | "target_environment"
  >;

  try {
    await getMomoAccessToken(credentials);
    const label = environment === "sandbox" ? "Sandbox" : "Production";
    return NextResponse.json({
      success: true,
      message: `Successfully connected to MTN MoMo ${label}.`,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "MTN MoMo connection failed";
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
