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

export type BuyersCar = {
  jobId: string;
  locationId: string;
  organizationId: string;
  boughtAt: string | null;
  quoteWanted: boolean;
  buyer: { id: string; name: string };
  vehicle: { id: string; registration: string };
  /** Who the car is on file for now. Null when nobody. */
  owner: { id: string; name: string } | null;
};

/** The buyer and the car behind a pre-purchase inspection. Null for any other inspection. */
export async function loadBuyersCar(admin: ReturnType<typeof createAdminClient>, inspectionId: string): Promise<BuyersCar | null> {
  const { data, error } = await admin
    .from("inspections")
    .select(
      "pre_purchase, bought_at, repair_quote_wanted, location:locations(id, organization_id), job:jobs(id, customer:customers(id, full_name), vehicle:vehicles(id, registration, owner:customers(id, full_name)))",
    )
    .eq("id", inspectionId)
    .maybeSingle();
  if (error) throw new Error(`inspection lookup failed: ${error.message}`);
  type Person = { id: string; full_name: string | null };
  const row = data as unknown as {
    pre_purchase: boolean;
    bought_at: string | null;
    repair_quote_wanted: boolean;
    location: { id: string; organization_id: string };
    job: { id: string; customer: Person | null; vehicle: { id: string; registration: string; owner: Person | null } | null } | null;
  } | null;
  if (!row?.pre_purchase || !row.job?.customer || !row.job.vehicle) return null;
  const person = (p: Person) => ({ id: p.id, name: p.full_name ?? "The customer" });
  const { id, registration, owner } = row.job.vehicle;
  return {
    jobId: row.job.id,
    locationId: row.location.id,
    organizationId: row.location.organization_id,
    boughtAt: row.bought_at,
    quoteWanted: row.repair_quote_wanted,
    buyer: person(row.job.customer),
    vehicle: { id, registration },
    owner: owner && person(owner),
  };
}
