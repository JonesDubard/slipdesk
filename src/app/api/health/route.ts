import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Public health check for UptimeRobot / load balancers.
 * No auth. Probes Supabase with a one-row select on public.jobs.
 */
export async function GET() {
  const timestamp = new Date().toISOString();

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const supabase = createAdminClient() as any;
    const { error } = await supabase.from("jobs").select("id").limit(1);

    if (error) {
      console.error("[health] database check failed:", error.message);
      return NextResponse.json(
        {
          status: "unhealthy",
          timestamp,
          error: "database_unreachable",
          detail: error.message,
        },
        { status: 500 },
      );
    }

    return NextResponse.json({ status: "healthy", timestamp });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.error("[health] check failed:", err);
    return NextResponse.json(
      {
        status: "unhealthy",
        timestamp,
        error: "database_unreachable",
        detail,
      },
      { status: 500 },
    );
  }
}
