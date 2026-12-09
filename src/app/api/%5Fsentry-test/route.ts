import * as Sentry from "@sentry/nextjs";
import { NextResponse } from "next/server";

export async function GET() {
  if (
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PUBLIC_SENTRY_ENABLED !== "true"
  ) {
    return NextResponse.json({ error: "disabled" }, { status: 404 });
  }
  throw new Error("SlipDesk sentry test error — ignore");
}
