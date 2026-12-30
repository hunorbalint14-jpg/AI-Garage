import { isCronAuthorized } from "@/lib/cron/auth";
import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runServicePlanSweep } from "@/lib/plan-notices";
import { recordCronRun } from "@/lib/platform/cron-runs";

// Renewal reminders and platform fee changes for service plans. /api/cron/tick
// calls this once per UTC day; a second run the same day sends nothing twice.
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (!isCronAuthorized(authHeader)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const __t0 = Date.now();

  const results = await runServicePlanSweep(admin);

  console.log("[cron/service-plans]", results);
  await recordCronRun(
    admin,
    "cron/service-plans",
    results.errors.length === 0,
    Date.now() - __t0,
    `reminded ${results.reminded}, fees changed ${results.feesChanged}, checked ${results.checked}` +
      (results.errors.length ? ` — ${results.errors[0]}`.slice(0, 200) : ""),
  );
  return NextResponse.json({ success: true, ...results });
}
