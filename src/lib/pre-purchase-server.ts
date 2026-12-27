import type { createAdminClient } from "@/lib/supabase/admin";
import { lookupMotHistory } from "@/lib/dvla";
import { parseDvsaDate } from "@/lib/dvsa-dates";
import { checkVehicleRecalls } from "@/lib/dvsa-recalls";
import { odometerToMiles } from "@/lib/mot-history";
import type { VehicleFacts } from "@/lib/pre-purchase";

/** True when the job is for a service sold as a pre-purchase inspection. */
export async function isPrePurchaseJob(admin: ReturnType<typeof createAdminClient>, jobId: string): Promise<boolean> {
  const { data, error } = await admin
    .from("job_items")
    .select("id, service:services!inner(pre_purchase)")
    .eq("job_id", jobId)
    .eq("service.pre_purchase", true)
    .limit(1);
  if (error) throw new Error(`pre-purchase check failed: ${error.message}`);
  return (data ?? []).length > 0;
}

/** Never fails: whatever DVSA can't answer is null, and the report says so. */
export async function loadVehicleFacts(registration: string): Promise<VehicleFacts> {
  const [mot, recall] = await Promise.all([lookupMotHistory(registration), checkVehicleRecalls(registration)]);
  const tests = mot.success
    ? mot.tests
        .flatMap((t) => {
          const date = parseDvsaDate(t.completedDate);
          return date
            ? [{ date, result: t.testResult, miles: odometerToMiles(t.odometerValue, t.odometerUnit), defects: t.defects, expiry: parseDvsaDate(t.expiryDate) }]
            : [];
        })
        .sort((a, b) => b.date.localeCompare(a.date))
    : [];
  return {
    mot: mot.success
      ? {
          expiry: tests.find((t) => t.result === "PASSED" && t.expiry)?.expiry ?? null,
          tests: tests.map(({ date, result, miles, defects }) => ({ date, result, miles, defects })),
        }
      : null,
    outstandingRecall: recall.success && recall.known ? recall.hasRecall : null,
  };
}
