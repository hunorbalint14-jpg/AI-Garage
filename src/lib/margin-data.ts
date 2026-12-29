import { createAdminClient } from "@/lib/supabase/admin";
import { allRows, allRowsFor } from "@/lib/all-rows";
import { aggregateMargins, type MarginLine, type PeriodJob, type PeriodMargin } from "@/lib/margin";

// Server half of the period-margin maths (#502 PR 2): one fetch used by the
// reports page, the dashboard tiles, and the digest note. Period membership
// = jobs whose invoice was PAID in the window (reconciles with the money
// reports); a job's clocked time counts in full, whenever it was worked.

type Admin = ReturnType<typeof createAdminClient>;

export async function fetchPeriodMargin(
  admin: Admin,
  args: {
    /** invoices scope — org-wide or a single branch (the reports pattern). */
    scopeColumn: "organization_id" | "location_id";
    scopeValue: string;
    fromIso: string;
    toIso: string;
    labourCostRate: number | null;
  },
): Promise<PeriodMargin> {
  // A failed load throws, so nobody reads a zero that isn't one.
  const paidRows = await allRows<{ job_id: string; credit_notes: { subtotal: number }[] }>((a, b) =>
    admin
      .from("invoices")
      .select("job_id, credit_notes(subtotal)")
      .eq(args.scopeColumn, args.scopeValue)
      .in("status", ["paid", "part_refunded"])
      .gte("paid_at", args.fromIso)
      .lt("paid_at", args.toIso)
      .not("job_id", "is", null)
      .order("id")
      .range(a, b),
  );
  const jobIds = [...new Set(paidRows.map((r) => r.job_id))];
  if (jobIds.length === 0) return aggregateMargins([], args.labourCostRate);

  type LineRow = MarginLine & { job_id: string; service: { category: string | null } | null };
  const [lineRows, timeRows] = await Promise.all([
    allRowsFor<LineRow>(jobIds, (ids, a, b) =>
      admin
        .from("job_items")
        .select("job_id, type, quantity, unit_price, unit_cost, service:services(category)")
        .in("job_id", ids)
        .order("id")
        .range(a, b),
    ),
    allRowsFor<{ job_id: string; duration_minutes: number }>(jobIds, (ids, a, b) =>
      admin
        .from("job_time_entries")
        .select("job_id, duration_minutes")
        .in("job_id", ids)
        .not("duration_minutes", "is", null)
        .order("id")
        .range(a, b),
    ),
  ]);

  const linesByJob = new Map<string, LineRow[]>();
  for (const l of lineRows) {
    linesByJob.set(l.job_id, [...(linesByJob.get(l.job_id) ?? []), l]);
  }
  // Money given back comes off what the job sold for.
  for (const r of paidRows) {
    for (const c of r.credit_notes) {
      linesByJob.get(r.job_id)?.push({ job_id: r.job_id, type: "other", quantity: 1, unit_price: -c.subtotal, unit_cost: null, service: null });
    }
  }
  const minutesByJob = new Map<string, number>();
  for (const t of timeRows) {
    minutesByJob.set(t.job_id, (minutesByJob.get(t.job_id) ?? 0) + t.duration_minutes);
  }

  const jobs: PeriodJob[] = jobIds.map((id) => {
    const lines = linesByJob.get(id) ?? [];
    // Dominant category: the largest labour line's service category.
    const labour = lines
      .filter((l) => l.type === "labour")
      .sort((a, b) => b.quantity * b.unit_price - a.quantity * a.unit_price);
    const category = labour.find((l) => l.service?.category)?.service?.category ?? "General";
    return { lines, clockedMinutes: minutesByJob.get(id) ?? 0, category };
  });

  return aggregateMargins(jobs, args.labourCostRate);
}

export async function orgLabourCostRate(admin: Admin, organizationId: string): Promise<number | null> {
  const { data, error } = await admin
    .from("organizations")
    .select("labour_cost_rate")
    .eq("id", organizationId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const rate = (data as { labour_cost_rate: number | null } | null)?.labour_cost_rate;
  return rate !== null && rate !== undefined ? Number(rate) : null;
}
