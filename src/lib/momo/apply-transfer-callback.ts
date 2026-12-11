import * as Sentry from "@sentry/nextjs";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAuditServer } from "@/lib/audit-server";

export type ApplyMomoTransferCallbackInput = {
  referenceId: string;
  status: string;
  reason?: string | null;
};

export type ApplyMomoTransferCallbackResult = {
  found: boolean;
  updated: boolean;
  lineId?: string;
  companyId?: string;
  previousStatus?: string | null;
  newStatus?: "successful" | "failed";
};

function mapMtnStatus(
  raw: string,
): "successful" | "failed" | null {
  const normalized = raw.trim().toUpperCase();
  if (normalized === "SUCCESSFUL") return "successful";
  if (normalized === "FAILED") return "failed";
  return null;
}

/**
 * Apply an MTN MoMo disbursement callback to pay_run_lines by momo_reference_id.
 * Idempotent for already-successful rows. No-ops for non-terminal MTN statuses.
 */
export async function applyMomoTransferCallback(
  input: ApplyMomoTransferCallbackInput,
): Promise<ApplyMomoTransferCallbackResult> {
  const referenceId = String(input.referenceId ?? "").trim();
  if (!referenceId) {
    return { found: false, updated: false };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;

  try {
    const { data: line, error: fetchErr } = await admin
      .from("pay_run_lines")
      .select("id, company_id, pay_run_id, momo_status, momo_error, momo_reference_id")
      .eq("momo_reference_id", referenceId)
      .maybeSingle();

    if (fetchErr) throw new Error(fetchErr.message);
    if (!line) {
      return { found: false, updated: false };
    }

    const previousStatus = (line.momo_status as string | null) ?? null;
    const mapped = mapMtnStatus(String(input.status ?? ""));

    // Non-terminal MTN statuses are acknowledged but not applied.
    if (!mapped) {
      return {
        found: true,
        updated: false,
        lineId: line.id,
        companyId: line.company_id,
        previousStatus,
      };
    }

    // Idempotent: never overwrite a successful payout.
    if (previousStatus === "successful") {
      return {
        found: true,
        updated: false,
        lineId: line.id,
        companyId: line.company_id,
        previousStatus,
        newStatus: "successful",
      };
    }

    const reason =
      mapped === "failed"
        ? String(input.reason ?? "").trim().slice(0, 500) || null
        : null;

    const patch: Record<string, unknown> = {
      momo_status: mapped,
      momo_error: reason,
    };

    const { error: updateErr } = await admin
      .from("pay_run_lines")
      .update(patch)
      .eq("id", line.id);

    if (updateErr) throw new Error(updateErr.message);

    await logAuditServer(admin, {
      companyId: String(line.company_id),
      action: "payroll.momo_callback",
      entityType: "pay_run_line",
      entityId: String(line.id),
      oldValue: { momo_status: previousStatus, momo_reference_id: referenceId },
      newValue: {
        momo_status: mapped,
        momo_error: reason,
        pay_run_id: line.pay_run_id,
      },
    });

    return {
      found: true,
      updated: true,
      lineId: line.id,
      companyId: line.company_id,
      previousStatus,
      newStatus: mapped,
    };
  } catch (err) {
    Sentry.captureException(err, {
      tags: { momo: "transfer_callback" },
      extra: { referenceId, status: input.status },
    });
    throw err;
  }
}
