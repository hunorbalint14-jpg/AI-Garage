import { verifyBookingConfirmAccess } from "@/lib/booking-confirm";
import { createAdminClient } from "@/lib/supabase/admin";
import { visitAddressLine } from "@/lib/visits";
import { ConfirmButtons } from "./confirm-buttons";
import { onBrandColor } from "@/lib/brand-color";
import { getCurrentTenant } from "@/lib/tenant-data";
import { addressOneLine, garageLabel } from "@/lib/garage-identity";
import { PhoneLink } from "@/components/phone-link";

export const metadata = { title: "Confirm your booking" };

export const dynamic = "force-dynamic";

type OrgBrand = { name: string; primary_color: string | null; logo_url: string | null };

function Shell({ accent, children }: { accent: string; children: React.ReactNode }) {
  return (
    <div className="dark min-h-screen bg-[#0b0d11] text-white flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-8">
        <div className="mb-6 h-1 w-12 rounded-full" style={{ backgroundColor: accent }} />
        {children}
      </div>
    </div>
  );
}

export default async function ConfirmBookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { id } = await params;
  const { t } = await searchParams;
  const verify = await verifyBookingConfirmAccess(id, t ?? null);

  if (!verify.ok) {
    const tenant = await getCurrentTenant();
    const { data: org } = tenant
      ? await createAdminClient().from("organizations").select("phone").eq("id", tenant.organization.id).maybeSingle()
      : { data: null };
    return (
      <Shell accent="#22c55e">
        <h1 className="text-lg font-semibold text-white">Link unavailable</h1>
        <p className="mt-2 text-sm text-gray-300">
          This confirmation link is invalid, or the booking has already taken place or changed.
          To check your appointment,{" "}
          {org?.phone ? <>call {tenant!.organization.name} on <PhoneLink phone={org.phone} /></> : "please contact the garage"}.
        </p>
      </Shell>
    );
  }

  const booking = verify.booking;
  const admin = createAdminClient();
  const [{ data: locationData }, { data: vehicleData }] = await Promise.all([
    admin
      .from("locations")
      .select("name, address, organization:organizations!organization_id(name, primary_color, logo_url)")
      .eq("id", booking.location_id)
      .maybeSingle(),
    booking.vehicle_id
      ? admin.from("vehicles").select("registration, make, model").eq("id", booking.vehicle_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const location = locationData as { name: string; address: string | null; organization: OrgBrand | null } | null;
  const vehicle = vehicleData as { registration: string; make: string | null; model: string | null } | null;
  const org = location?.organization;
  const garageName = org?.name ?? location?.name ?? "the garage";
  const accent = org?.primary_color ?? "#22c55e";

  const when = new Date(booking.scheduled_at).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <Shell accent={accent}>
      <div className="mb-5 flex items-center gap-3">
        {org?.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={org.logo_url} alt={garageName} className="h-8 w-auto object-contain" />
        ) : (
          <div
            className="flex h-8 w-8 items-center justify-center rounded-lg text-xs font-bold"
            style={{ backgroundColor: accent, color: onBrandColor(accent) }}
          >
            {garageName.charAt(0)}
          </div>
        )}
        <span className="text-sm font-medium text-gray-300">{garageName}</span>
      </div>

      <h1 className="text-lg font-semibold text-white">Your upcoming booking</h1>
      <dl className="mt-4 space-y-2 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-gray-400">When</dt>
          <dd className="text-right font-medium text-white">{when}</dd>
        </div>
        {!booking.visit_postcode && (
          <div className="flex justify-between gap-4">
            <dt className="text-gray-400">Where</dt>
            <dd className="text-right font-medium text-white">
              {garageLabel({ orgName: garageName, locationName: location?.name })}
              {location?.address && <span className="block font-normal text-gray-300">{addressOneLine(location.address)}</span>}
            </dd>
          </div>
        )}
        {booking.visit_postcode && (
          <div className="flex justify-between gap-4">
            <dt className="shrink-0 text-gray-400">We&apos;ll come to</dt>
            <dd className="text-right font-medium text-white">{visitAddressLine(booking)}</dd>
          </div>
        )}
        {vehicle && (
          <div className="flex justify-between gap-4">
            <dt className="text-gray-400">Vehicle</dt>
            <dd className="text-right font-medium text-white">
              {vehicle.registration}
              {(vehicle.make || vehicle.model) && (
                <span className="block text-xs font-normal text-gray-400">
                  {[vehicle.make, vehicle.model].filter(Boolean).join(" ")}
                </span>
              )}
            </dd>
          </div>
        )}
        <div className="flex justify-between gap-4">
          <dt className="text-gray-400">Type</dt>
          <dd className="text-right font-medium text-white">
            {booking.type === "mot" ? "MOT" : booking.type.charAt(0).toUpperCase() + booking.type.slice(1)}
          </dd>
        </div>
      </dl>

      <ConfirmButtons
        bookingId={booking.id}
        token={t!}
        accent={accent}
        initialConfirmed={Boolean(booking.confirmed_at)}
        initialRescheduleRequested={Boolean(booking.reschedule_requested_at)}
      />
    </Shell>
  );
}
