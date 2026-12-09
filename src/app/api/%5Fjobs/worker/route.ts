import { NextRequest, NextResponse } from "next/server";
import { claimJob, completeJob } from "@/lib/jobs/queue";

const WORKER_ID = "slipdesk-worker";

async function runWorker(req: NextRequest) {
  const secret = req.headers.get("x-cron-secret");
  if (!secret || secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const job = await claimJob(WORKER_ID);

    // claimJob already normalizes PostgREST null-composites; keep a guard here too.
    if (!job?.id) {
      return NextResponse.json({ status: "idle" });
    }

    console.log("[jobs/worker] claimed", {
      id: job.id,
      type: job.type,
      company_id: job.company_id,
      attempts: job.attempts,
    });

    if (job.type === "test_job") {
      await completeJob(job.id);
      return NextResponse.json({
        status: "completed",
        job: { ...job, status: "completed" },
      });
    }

    return NextResponse.json({ status: "claimed", job });
  } catch (err) {
    const message =
      err && typeof err === "object" && "message" in err
        ? String((err as { message: unknown }).message)
        : err instanceof Error
          ? err.message
          : "Worker failed";
    console.error("[jobs/worker] failed:", err);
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
