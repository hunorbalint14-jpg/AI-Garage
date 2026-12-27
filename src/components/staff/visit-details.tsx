import { directionsUrl, poundsText, visitAddressLine } from "@/lib/visits";

export type VisitInfo = {
  visit_postcode: string | null;
  visit_address: string | null;
  seller_name: string | null;
  seller_phone: string | null;
  visit_fee: number | null;
  visit_travel_minutes: number | null;
};

export const VISIT_COLUMNS = "visit_postcode, visit_address, seller_name, seller_phone, visit_fee, visit_travel_minutes";

/** Where the mechanic is going, for the booking and job pages. Nothing when the car comes to the garage. */
export function VisitDetails({ visit, children }: { visit: VisitInfo; children?: React.ReactNode }) {
  const address = visitAddressLine(visit);
  if (!address) return null;
  return (
    <section className="rounded-lg border p-4">
      <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ws-text-3 mb-3">Visit to the seller</h2>
      <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-sm sm:grid-cols-[140px_1fr]">
        <dt className="text-muted-foreground">Address</dt>
        <dd>
          {address}{" "}
          <a href={directionsUrl(address)} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap underline">
            Get directions
          </a>
          {!visit.visit_address && (
            <span className="block text-xs text-muted-foreground">The seller&apos;s details were deleted after the visit.</span>
          )}
        </dd>
        {visit.seller_name && (
          <>
            <dt className="text-muted-foreground">Seller</dt>
            <dd>{visit.seller_name}</dd>
          </>
        )}
        {visit.seller_phone && (
          <>
            <dt className="text-muted-foreground">Phone</dt>
            <dd>
              <a href={`tel:${visit.seller_phone.replace(/[^\d+]/g, "")}`} className="underline">{visit.seller_phone}</a>
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Call-out fee</dt>
        <dd>{visit.visit_fee === null ? "Not set yet" : poundsText(Number(visit.visit_fee))}</dd>
        <dt className="text-muted-foreground">Travel time</dt>
        <dd>{visit.visit_travel_minutes ?? 0} min each way</dd>
      </dl>
      {children}
    </section>
  );
}
