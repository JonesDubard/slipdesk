import { NextRequest, NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { applyMomoTransferCallback } from "@/lib/momo/apply-transfer-callback";

/**
 * MTN MoMo disbursement callback.
 * Always returns 200 after handling (including unknown referenceId).
 */
async function handleCallback(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const record =
      body && typeof body === "object" ? (body as Record<string, unknown>) : {};

    const referenceId = String(
      record.referenceId ??
        record.referenceid ??
        record.ReferenceId ??
        record.REFERENCEID ??
        "",
    ).trim();
    const status = String(
      record.status ?? record.Status ?? record.STATUS ?? "",
    ).trim();
    const reasonRaw =
      record.reason ?? record.Reason ?? record.STATUSREASON ?? record.statusReason;
    const reason =
      reasonRaw == null || reasonRaw === ""
        ? null
        : String(reasonRaw);

    if (!referenceId) {
      console.warn("[momo webhook] missing referenceId");
      Sentry.captureMessage("MoMo webhook missing referenceId", {
        level: "warning",
        extra: { body: record },
      });
    } else {
      const result = await applyMomoTransferCallback({
        referenceId,
        status,
        reason,
      });
      if (!result.found) {
        console.warn("[momo webhook] unknown referenceId", referenceId);
        Sentry.captureMessage("MoMo webhook unknown referenceId", {
          level: "info",
          extra: { referenceId, status },
        });
      }
    }
  } catch (err) {
    console.error("[momo webhook] handler error", err);
    Sentry.captureException(err, { tags: { momo: "webhook" } });
  }

  return NextResponse.json({ received: true }, { status: 200 });
}

export async function PUT(req: NextRequest) {
  return handleCallback(req);
}

export async function POST(req: NextRequest) {
  return handleCallback(req);
}
