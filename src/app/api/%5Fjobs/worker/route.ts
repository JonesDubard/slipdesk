import { NextRequest, NextResponse } from "next/server";
import { claimJob, completeJob, failJob } from "@/lib/jobs/queue";
import { processSendPayslipEmails } from "@/lib/jobs/processors/send-emails";
import { processMomoDisbursement } from "@/lib/jobs/processors/momo-disbursement";

const WORKER_ID = "slipdesk-worker";

async function runWorker(req: NextRequest) {
  const secret = req.headers.get("x-cron-secret");
  if (!secret || secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let jobId: string | null = null;

  try {
    const job = await claimJob(WORKER_ID);

    // claimJob already normalizes PostgREST null-composites; keep a guard here too.
    if (!job?.id) {
      return NextResponse.json({ status: "idle" });
    }

    jobId = job.id;

    console.log("[jobs/worker] claimed", {
      id: job.id,
      type: job.type,
      company_id: job.company_id,
      attempts: job.attempts,
    });

    switch (job.type) {
      case "test_job": {
        await completeJob(job.id);
        return NextResponse.json({
          status: "completed",
          job: { ...job, status: "completed" },
        });
      }
      case "send_payslip_emails": {
        const payload = (job.payload ?? {}) as {
          payRunId?: string;
          requestedBy?: string;
        };
        const result = await processSendPayslipEmails({
          payRunId: String(payload.payRunId ?? ""),
          requestedBy: payload.requestedBy,
        });
        await completeJob(job.id);
        return NextResponse.json({
          status: "completed",
          type: job.type,
          result,
        });
      }
      case "momo_process_batch": {
        const payload = (job.payload ?? {}) as {
          payRunId?: string;
          environment?: "sandbox" | "production";
          requestedBy?: string;
        };
        const result = await processMomoDisbursement({
          payRunId: String(payload.payRunId ?? ""),
          environment: payload.environment,
          requestedBy: payload.requestedBy,
        });
        await completeJob(job.id);
        return NextResponse.json({
          status: "completed",
          type: job.type,
          result,
        });
      }
      default: {
        await failJob(job.id, `unknown_job_type:${job.type}`);
        return NextResponse.json(
          { error: "unknown_job_type", type: job.type },
          { status: 400 },
        );
      }
    }
  } catch (err) {
    const message =
      err && typeof err === "object" && "message" in err
        ? String((err as { message: unknown }).message)
        : err instanceof Error
          ? err.message
          : "Worker failed";
    console.error("[jobs/worker] failed:", err);
    if (jobId) {
      try {
        await failJob(jobId, message);
      } catch (failErr) {
        console.error("[jobs/worker] failJob also failed:", failErr);
      }
    }
    return NextResponse.json(
      { error: "worker_failed", message },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest) {
  return runWorker(req);
}

/** Used by pg_cron + pg_net (migration 0032). */
export async function POST(req: NextRequest) {
  return runWorker(req);
}
