import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { resolveE2eEnv } from "./env";

let cached: SupabaseClient | null = null;

export function e2eAdminClient(): SupabaseClient {
  if (cached) return cached;
  const { url, serviceRole } = resolveE2eEnv();
  cached = createClient(url, serviceRole, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return cached;
}

export async function findPayslipEmailJob(companyId: string) {
  const admin = e2eAdminClient();
  const { data, error } = await admin
    .from("jobs")
    .select("id, type, status, company_id, created_at")
    .eq("company_id", companyId)
    .eq("type", "send_payslip_emails")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`jobs query failed: ${error.message}`);
  return data;
}

export async function getPartnerEstBonus(accountManagerId: string) {
  const admin = e2eAdminClient();
  const { data: companies, error: coErr } = await admin
    .from("companies")
    .select("id")
    .eq("account_manager_id", accountManagerId);
  if (coErr) throw new Error(coErr.message);
  const ids = (companies ?? []).map((c) => c.id);
  if (!ids.length) return 0;

  const { data: payments, error: payErr } = await admin
    .from("payments")
    .select("amount, status")
    .in("company_id", ids)
    .eq("status", "confirmed");
  if (payErr) throw new Error(payErr.message);

  const revenue = (payments ?? []).reduce(
    (sum, p) => sum + Number(p.amount ?? 0),
    0,
  );
  return Math.round(revenue * 0.1 * 100) / 100;
}

export async function ensurePendingPayment(opts: {
  paymentId: string;
  companyId: string;
  amount: number;
}) {
  const admin = e2eAdminClient();
  const { data: existing } = await admin
    .from("payments")
    .select("id, status")
    .eq("id", opts.paymentId)
    .maybeSingle();

  if (existing?.status === "confirmed") {
    // Re-seed a fresh pending payment so confirm flow is re-runnable.
    await admin.from("payments").delete().eq("id", opts.paymentId);
  }

  const row = {
    id: opts.paymentId,
    company_id: opts.companyId,
    amount: opts.amount,
    status: "pending",
    month: "2026-12",
    tier_requested: "standard",
    receipt_note: "E2E-TX-001",
    reference_id: `e2e-ref-${opts.paymentId.slice(0, 8)}`,
  };

  const { error } = await admin.from("payments").upsert(row, { onConflict: "id" });
  if (error) throw new Error(`payments upsert failed: ${error.message}`);
}
