import Link from "next/link";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { PageHeader } from "@/components/staff/page-header";
import { getPickerCustomer } from "@/app/staff/customer-picker-actions";
import { cachedActiveServices, cachedBays } from "@/lib/location-cache";
import { parseVisitSettings } from "@/lib/visits";
import { BookingForm } from "./booking-form";

export const metadata = { title: "New booking" };

export default async function NewBookingPage({
  searchParams,
}: {
  searchParams: Promise<{ customer?: string; vehicle?: string; date?: string }>;
}) {
  const params = await searchParams;
  const ctx = await requireStaffContext();
  const admin = createAdminClient();

  // Customers/vehicles come from the typeahead picker on demand — only a
  // ?customer= deep link needs resolving up front.
  const [cachedServices, bays, initialCustomer] = await Promise.all([
    cachedActiveServices(ctx.location.id),
    cachedBays(ctx.location.id),
    params.customer ? getPickerCustomer(params.customer) : Promise.resolve(null),
  ]);

  const services = cachedServices.map((s) => ({ ...s, category: s.category ?? "" }));

  // All branches in the org, so the form can name a customer's *home* branch
  // when it differs from the active branch they're being booked into.
  const { data: orgLocations } = await admin
    .from("locations")
    .select("id, name, inspection_visits")
    .eq("organization_id", ctx.organization.id);
  const branch = (orgLocations ?? []).find((l) => l.id === ctx.location.id);
  const locationNamesById: Record<string, string> = Object.fromEntries(
    ((orgLocations ?? []) as { id: string; name: string }[]).map((l) => [l.id, l.name]),
  );

  // Back to the day they came from.
  const backHref = params.date ? `/staff/bookings?date=${encodeURIComponent(params.date)}` : "/staff/bookings";

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href={backHref} className="text-sm text-muted-foreground underline">
          ← Back to bookings
        </Link>
      </div>
      <PageHeader title="New booking" description="Schedule an appointment for a customer." />
      <BookingForm
        cancelHref={backHref}
        services={services}
        bays={bays}
        initialCustomer={initialCustomer}
        defaultVehicleId={params.vehicle ?? null}
        activeLocationId={ctx.location.id}
        activeLocationName={ctx.location.name}
        locationNamesById={locationNamesById}
        inspectionPlace={parseVisitSettings(branch?.inspection_visits).place}
      />
    </div>
  );
}
