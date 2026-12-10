import { createAdminClient } from "@/lib/supabase/admin";
import { getMomoAccessToken, type MomoCredentials } from "@/lib/momo/auth";
import { initiateTransfer } from "@/lib/momo/transfer";
import { normalizePayoutPhone } from "@/lib/payroll/payout-csv";

export type MomoDisbursementPayload = {
  payRunId: string;
  environment?: "sandbox" | "production";
  requestedBy?: string;
};

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Background processor: initiate MoMo transfers for mtn_momo lines on a pay run.
 */
export async function processMomoDisbursement(
  payload: MomoDisbursementPayload,
): Promise<{ attempted: number; processing: number; failed: number }> {
  const payRunId = payload?.payRunId?.trim();
  if (!payRunId) throw new Error("payRunId is required");

  const environment =
    payload.environment === "production" ? "production" : "sandbox";

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  const { data: run, error: runErr } = await admin
    .from("pay_runs")
    .select("id, company_id, status")
    .eq("id", payRunId)
    .maybeSingle();

  if (runErr) throw new Error(runErr.message);
  if (!run) throw new Error("Pay run not found");

  const companyId = String(run.company_id);

  const { data: credRow, error: credErr } = await admin
    .from("company_momo_credentials")
    .select(
      "environment, user_id, credential_token, subscription_key, target_environment",
    )
    .eq("company_id", companyId)
    .eq("environment", environment)
    .maybeSingle();

  if (credErr) throw new Error(credErr.message);
  if (!credRow) {
    throw new Error(
      `MoMo credentials not configured for ${environment}. Save them in Settings → Integrations.`,
    );
  }

  const credentials = credRow as MomoCredentials;
  const accessToken = await getMomoAccessToken(credentials);

  const { data: lineRows, error: lineErr } = await admin
    .from("pay_run_lines")
    .select(
      "id, employee_id, currency, net_pay, momo_status, momo_reference_id",
    )
    .eq("pay_run_id", payRunId);

  if (lineErr) throw new Error(lineErr.message);
  if (!lineRows?.length) {
    return { attempted: 0, processing: 0, failed: 0 };
  }

  const empIds = [
    ...new Set(
      (lineRows as { employee_id?: string }[])
        .map((l) => l.employee_id)
        .filter(Boolean) as string[],
    ),
  ];

  const { data: emps } = empIds.length
    ? await admin
        .from("employees")
        .select("id, payment_method, momo_number, phone_e164, phone")
        .in("id", empIds)
    : { data: [] };

  type EmpRow = {
    id: string;
    payment_method?: string | null;
    momo_number?: string | null;
    phone_e164?: string | null;
    phone?: string | null;
  };
  const empById = new Map<string, EmpRow>(
    ((emps ?? []) as EmpRow[]).map((e) => [e.id, e]),
  );

  let attempted = 0;
  let processing = 0;
  let failed = 0;

  for (const row of lineRows as {
    id: string;
    employee_id?: string;
    currency?: string;
    net_pay?: number;
    momo_status?: string | null;
  }[]) {
    const emp = row.employee_id ? empById.get(row.employee_id) : undefined;
    if (!emp || emp.payment_method !== "mtn_momo") continue;

    const status = String(row.momo_status ?? "pending");
    if (status !== "pending") continue;

    attempted += 1;
    const phoneWithPlus = normalizePayoutPhone(
      String(emp.momo_number ?? ""),
      emp.phone_e164 ?? emp.phone,
    );
    const partyId = phoneWithPlus ? phoneWithPlus.replace(/^\+/, "") : "";

    if (!partyId) {
      failed += 1;
      await admin
        .from("pay_run_lines")
        .update({
          momo_status: "failed",
          momo_error: "Missing or invalid MoMo phone number",
        })
        .eq("id", row.id);
      await sleep(200);
      continue;
    }

    try {
      const referenceId = await initiateTransfer({
        credentials,
        accessToken,
        amount: Number(row.net_pay ?? 0),
        currency: String(row.currency ?? "USD"),
        externalId: payRunId,
        partyId,
      });

      await admin
        .from("pay_run_lines")
        .update({
          momo_reference_id: referenceId,
          momo_status: "processing",
          momo_error: null,
        })
        .eq("id", row.id);
      processing += 1;
    } catch (err) {
      failed += 1;
      const message =
        err instanceof Error ? err.message : "MoMo transfer failed";
      await admin
        .from("pay_run_lines")
        .update({
          momo_status: "failed",
          momo_error: message.slice(0, 500),
        })
        .eq("id", row.id);
    }

    await sleep(200);
  }

  return { attempted, processing, failed };
}
