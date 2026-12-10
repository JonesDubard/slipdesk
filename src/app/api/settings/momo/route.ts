import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveAppCompanyAccess } from "@/lib/auth/resolve-app-company";
import { assertNotDemoCompany } from "@/lib/demo/assert-not-demo";
import type { Role } from "@/lib/rbac";

const CRED_ENVIRONMENTS = ["sandbox", "production"] as const;
const TARGET_ENVIRONMENTS = ["mtnliberia", "sandbox"] as const;

type CredEnvironment = (typeof CRED_ENVIRONMENTS)[number];
type TargetEnvironment = (typeof TARGET_ENVIRONMENTS)[number];

function canManageMomo(role: Role): boolean {
  return (
    role === "company_owner" ||
    role === "finance_manager" ||
    role === "super_admin"
  );
}

function maskSecret(value: string | null | undefined): string | null {
  const v = String(value ?? "");
  if (!v) return null;
  const last4 = v.slice(-4);
  return `****${last4}`;
}

function parseEnvironment(raw: unknown): CredEnvironment {
  const v = String(raw ?? "sandbox").trim().toLowerCase();
  return CRED_ENVIRONMENTS.includes(v as CredEnvironment)
    ? (v as CredEnvironment)
    : "sandbox";
}

function parseTargetEnvironment(raw: unknown): TargetEnvironment | null {
  const v = String(raw ?? "").trim().toLowerCase();
  return TARGET_ENVIRONMENTS.includes(v as TargetEnvironment)
    ? (v as TargetEnvironment)
    : null;
}

function looksMaskedOrEmpty(value: unknown): boolean {
  const v = String(value ?? "").trim();
  if (!v) return true;
  // Client may re-submit masked display values
  if (v.startsWith("****")) return true;
  return false;
}

function toResponse(row: {
  environment: string;
  user_id: string;
  credential_token: string;
  subscription_key: string;
  target_environment: string;
  updated_at: string;
} | null) {
  if (!row) {
    return {
      configured: false,
      environment: "sandbox" as CredEnvironment,
      userId: "",
      targetEnvironment: "mtnliberia" as TargetEnvironment,
      credentialTokenMasked: null as string | null,
      subscriptionKeyMasked: null as string | null,
      updatedAt: null as string | null,
    };
  }
  return {
    configured: true,
    environment: row.environment as CredEnvironment,
    userId: row.user_id,
    targetEnvironment: row.target_environment,
    credentialTokenMasked: maskSecret(row.credential_token),
    subscriptionKeyMasked: maskSecret(row.subscription_key),
    updatedAt: row.updated_at,
  };
}

async function gate() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const access = await resolveAppCompanyAccess(user.id, supabase);
  if (!access) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  if (!canManageMomo(access.role)) {
    return {
      error: NextResponse.json(
        { error: "Owner or Finance Manager only" },
        { status: 403 },
      ),
    };
  }

  return { access };
}

/** GET /api/settings/momo?environment=sandbox|production */
export async function GET(req: NextRequest) {
  const ctx = await gate();
  if ("error" in ctx && ctx.error) return ctx.error;

  const environment = parseEnvironment(
    req.nextUrl.searchParams.get("environment"),
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = ctx.access.admin as any;
  const { data, error } = await db
    .from("company_momo_credentials")
    .select(
      "environment, user_id, credential_token, subscription_key, target_environment, updated_at",
    )
    .eq("company_id", ctx.access.companyId)
    .eq("environment", environment)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json(toResponse(data));
}

/** POST /api/settings/momo — upsert credentials for one environment slot. */
export async function POST(req: NextRequest) {
  const ctx = await gate();
  if ("error" in ctx && ctx.error) return ctx.error;

  const blocked = await assertNotDemoCompany(
    ctx.access.admin,
    ctx.access.companyId,
  );
  if (blocked) return blocked;

  const body = await req.json().catch(() => ({}));
  const environment = parseEnvironment(body.environment);
  const userId = String(body.userId ?? "").trim();
  const targetEnvironment = parseTargetEnvironment(body.targetEnvironment);
  const credentialTokenRaw = String(body.credentialToken ?? "");
  const subscriptionKeyRaw = String(body.subscriptionKey ?? "");

  if (!userId) {
    return NextResponse.json({ error: "userId is required" }, { status: 400 });
  }
  if (!targetEnvironment) {
    return NextResponse.json(
      { error: "targetEnvironment must be mtnliberia or sandbox" },
      { status: 400 },
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = ctx.access.admin as any;

  const { data: existing } = await db
    .from("company_momo_credentials")
    .select("credential_token, subscription_key")
    .eq("company_id", ctx.access.companyId)
    .eq("environment", environment)
    .maybeSingle();

  const credentialToken = looksMaskedOrEmpty(credentialTokenRaw)
    ? String(existing?.credential_token ?? "").trim()
    : credentialTokenRaw.trim();
  const subscriptionKey = looksMaskedOrEmpty(subscriptionKeyRaw)
    ? String(existing?.subscription_key ?? "").trim()
    : subscriptionKeyRaw.trim();

  if (!credentialToken) {
    return NextResponse.json(
      { error: "credentialToken is required" },
      { status: 400 },
    );
  }
  if (!subscriptionKey) {
    return NextResponse.json(
      { error: "subscriptionKey is required" },
      { status: 400 },
    );
  }

  const { data, error } = await db
    .from("company_momo_credentials")
    .upsert(
      {
        company_id: ctx.access.companyId,
        environment,
        user_id: userId,
        credential_token: credentialToken,
        subscription_key: subscriptionKey,
        target_environment: targetEnvironment,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "company_id,environment" },
    )
    .select(
      "environment, user_id, credential_token, subscription_key, target_environment, updated_at",
    )
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json(toResponse(data));
}
