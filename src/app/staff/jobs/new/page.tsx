import Link from "next/link";
import { requireStaffContext } from "@/lib/staff-context";
import { getPickerCustomer } from "@/app/staff/customer-picker-actions";
import { cachedActiveServices } from "@/lib/location-cache";
import { PageHeader } from "@/components/staff/page-header";
import { NewJobForm } from "./new-job-form";

export const metadata = { title: "New job" };

export default async function NewJobPage({
  searchParams,
}: {
  searchParams: Promise<{ customer?: string; vehicle?: string }>;
}) {
  const { customer, vehicle } = await searchParams;
  const ctx = await requireStaffContext();
  const [services, initialCustomer] = await Promise.all([
    cachedActiveServices(ctx.location.id),
    customer ? getPickerCustomer(customer) : null,
  ]);

  return (
    <div className="flex flex-col gap-6">
      <Link href="/staff/jobs" className="self-start text-sm text-muted-foreground underline">
        ← Back to jobs
      </Link>
      <PageHeader title="New job" description="For a car that's here now. To arrange a later day, make a booking." />
      <NewJobForm
        // A buyer's inspection needs the seller's details, so it starts from a booking.
        services={services.filter((s) => !s.pre_purchase).map((s) => ({ id: s.id, name: s.name, minutes: s.duration_minutes }))}
        initialCustomer={initialCustomer}
        initialVehicleId={vehicle ?? null}
        branchId={ctx.location.id}
      />
    </div>
  );
}
