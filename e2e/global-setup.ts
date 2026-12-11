import { mkdirSync, writeFileSync } from "fs";
import { dirname } from "path";
import { createClient } from "@supabase/supabase-js";
import {
  CREDENTIALS_PATH,
  type E2eCredentials,
} from "./fixtures/credentials";
import {
  E2E_CLIENT_EMAIL,
  E2E_COMPANY_ID,
  E2E_COMPANY_NAME,
  E2E_PARTNER_EMAIL,
  E2E_PASSWORD,
  E2E_PAYMENT_AMOUNT,
  E2E_PAYMENT_ID,
  resolveE2eEnv,
} from "./fixtures/env";

async function ensureUser(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  email: string,
  password: string,
  metadata: Record<string, unknown>,
): Promise<string> {
  const { data: listed } = await admin.auth.admin.listUsers({ perPage: 200 });
  const existing = listed?.users?.find(
    (u: { email?: string }) => u.email?.toLowerCase() === email.toLowerCase(),
  );
  if (existing) {
    await admin.auth.admin.updateUserById(existing.id, {
      password,
      email_confirm: true,
      user_metadata: metadata,
    });
    return existing.id as string;
  }
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: metadata,
  });
  if (error) throw new Error(`createUser(${email}): ${error.message}`);
  return data.user.id as string;
}

async function cleanupOwnedCompanies(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  ownerId: string,
  keepId?: string,
) {
  const { data: owned } = await admin
    .from("companies")
    .select("id")
    .eq("owner_id", ownerId);
  for (const row of owned ?? []) {
    if (keepId && row.id === keepId) continue;
    await admin.from("companies").delete().eq("id", row.id);
  }
}

export default async function globalSetup() {
  const { url, serviceRole, adminEmail } = resolveE2eEnv();
  const admin = createClient(url, serviceRole, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Health check — fail fast if local Supabase is down.
  const { error: pingErr } = await admin.from("companies").select("id").limit(1);
  if (pingErr) {
    throw new Error(
      `E2E seed cannot reach Supabase at ${url}: ${pingErr.message}. Start local stack with \`npx supabase start\`.`,
    );
  }

  const partnerName = "E2E Partner";

  const adminId = await ensureUser(admin, adminEmail, E2E_PASSWORD, {
    full_name: "E2E Platform Admin",
  });
  await cleanupOwnedCompanies(admin, adminId);
  await admin.from("profiles").upsert({
    id: adminId,
    email: adminEmail,
    role: "admin",
    company_name: "Slipdesk Platform",
    company_id: null,
  });

  const clientId = await ensureUser(admin, E2E_CLIENT_EMAIL, E2E_PASSWORD, {
    company_name: E2E_COMPANY_NAME,
    full_name: "E2E Client Owner",
  });

  const partnerId = await ensureUser(admin, E2E_PARTNER_EMAIL, E2E_PASSWORD, {
    role: "account_manager",
    full_name: partnerName,
  });
  await cleanupOwnedCompanies(admin, partnerId);

  // Partner profile (no company — clear any leftover Enter Workspace context)
  await admin.from("profiles").upsert({
    id: partnerId,
    email: E2E_PARTNER_EMAIL,
    role: "member",
    company_name: partnerName,
    company_id: null,
  });
  await admin
    .from("profiles")
    .update({ company_id: null })
    .eq("id", partnerId);

  // Account manager row
  const { data: existingAm } = await admin
    .from("account_managers")
    .select("id")
    .eq("user_id", partnerId)
    .maybeSingle();

  let accountManagerId = existingAm?.id as string | undefined;
  if (!accountManagerId) {
    const { data: am, error: amErr } = await admin
      .from("account_managers")
      .insert({
        user_id: partnerId,
        name: partnerName,
        email: E2E_PARTNER_EMAIL,
        status: "active",
      })
      .select("id")
      .single();
    if (amErr) throw new Error(`account_managers insert: ${amErr.message}`);
    accountManagerId = am.id;
  } else {
    await admin
      .from("account_managers")
      .update({
        name: partnerName,
        email: E2E_PARTNER_EMAIL,
        status: "active",
      })
      .eq("id", accountManagerId);
  }

  // Client company (fixed id)
  const companyPayload = {
    id: E2E_COMPANY_ID,
    owner_id: clientId,
    name: E2E_COMPANY_NAME,
    email: E2E_CLIENT_EMAIL,
    admin_email: E2E_CLIENT_EMAIL,
    billing_bypass: true,
    subscription_tier: "standard",
    subscription_status: "active",
    is_locked: false,
    locked_reason: null,
    is_demo: false,
    account_manager_id: accountManagerId,
    pricing_model: "tiered",
  };

  const { data: existingCo } = await admin
    .from("companies")
    .select("id")
    .eq("id", E2E_COMPANY_ID)
    .maybeSingle();

  if (existingCo) {
    const { error } = await admin
      .from("companies")
      .update(companyPayload)
      .eq("id", E2E_COMPANY_ID);
    if (error) throw new Error(`companies update: ${error.message}`);
  } else {
    const { error } = await admin.from("companies").insert(companyPayload);
    if (error) throw new Error(`companies insert: ${error.message}`);
  }

  // Remove trigger-created extras for the client (keep Acme only).
  await cleanupOwnedCompanies(admin, clientId, E2E_COMPANY_ID);

  await admin.from("profiles").upsert({
    id: clientId,
    email: E2E_CLIENT_EMAIL,
    role: "owner",
    company_name: E2E_COMPANY_NAME,
    company_id: E2E_COMPANY_ID,
  });

  await admin.from("company_members").upsert(
    {
      company_id: E2E_COMPANY_ID,
      user_id: clientId,
      role: "company_owner",
      invited_email: E2E_CLIENT_EMAIL,
      status: "active",
    },
    { onConflict: "company_id,user_id" },
  );

  // Partner membership as payroll_officer (Enter Workspace path).
  await admin.from("company_members").upsert(
    {
      company_id: E2E_COMPANY_ID,
      user_id: partnerId,
      role: "payroll_officer",
      invited_email: E2E_PARTNER_EMAIL,
      status: "active",
    },
    { onConflict: "company_id,user_id" },
  );

  // Pending payment for admin confirm → bonus assertion.
  await admin.from("payments").delete().eq("id", E2E_PAYMENT_ID);
  const { error: payErr } = await admin.from("payments").insert({
    id: E2E_PAYMENT_ID,
    company_id: E2E_COMPANY_ID,
    amount: E2E_PAYMENT_AMOUNT,
    status: "pending",
    month: "2026-12",
    tier_requested: "standard",
    receipt_note: "E2E-TX-001",
    reference_id: `e2e-ref-${Date.now()}`,
  });
  if (payErr) throw new Error(`payments insert: ${payErr.message}`);

  const creds: E2eCredentials = {
    admin: { email: adminEmail, password: E2E_PASSWORD, userId: adminId },
    partner: {
      email: E2E_PARTNER_EMAIL,
      password: E2E_PASSWORD,
      userId: partnerId,
      accountManagerId: accountManagerId!,
      name: partnerName,
    },
    client: {
      email: E2E_CLIENT_EMAIL,
      password: E2E_PASSWORD,
      userId: clientId,
    },
    company: { id: E2E_COMPANY_ID, name: E2E_COMPANY_NAME },
    payment: { id: E2E_PAYMENT_ID, amount: E2E_PAYMENT_AMOUNT },
  };

  mkdirSync(dirname(CREDENTIALS_PATH), { recursive: true });
  writeFileSync(CREDENTIALS_PATH, JSON.stringify(creds, null, 2), "utf8");
  console.log(`[e2e] Seeded credentials → ${CREDENTIALS_PATH}`);
}
