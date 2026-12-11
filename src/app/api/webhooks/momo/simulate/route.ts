import { NextRequest, NextResponse } from "next/server";
import { applyMomoTransferCallback } from "@/lib/momo/apply-transfer-callback";

/**
 * Dev / cron-gated simulator for MoMo transfer callbacks.
 * Allowed when NODE_ENV !== "production" OR x-cron-secret matches CRON_SECRET.
 */
export async function POST(req: NextRequest) {
  const allowed =
    process.env.NODE_ENV !== "production" ||
    (Boolean(process.env.CRON_SECRET) &&
      req.headers.get("x-cron-secret") === process.env.CRON_SECRET);

  if (!allowed) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await req.json().catch(() => ({}));
  const record =
    body && typeof body === "object" ? (body as Record<string, unknown>) : {};

  const referenceId = String(record.referenceId ?? "").trim();
  const status = String(record.status ?? "").trim();
  const reason =
    record.reason == null || record.reason === ""
      ? null
      : String(record.reason);

  if (!referenceId || !status) {
    return NextResponse.json(
      { error: "referenceId and status are required" },
      { status: 400 },
    );
  }

  try {
    const result = await applyMomoTransferCallback({
      referenceId,
      status,
      reason,
    });
    return NextResponse.json(
      {
        received: true,
        found: result.found,
        updated: result.updated,
        lineId: result.lineId ?? null,
        previousStatus: result.previousStatus ?? null,
        newStatus: result.newStatus ?? null,
      },
      { status: 200 },
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to apply MoMo callback";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
