import { after } from "next/server";
import { Check } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyCheckAccess, type CheckVerifyReason } from "@/lib/inspection-links";
import { createInspectionReadUrls } from "@/lib/inspection-media";
import { logAudit } from "@/lib/audit";
import { garageLabel } from "@/lib/garage-identity";
import { CheckResponse, type PricedFinding } from "./check-response";
import { PrePurchaseReport } from "./pre-purchase-report";
import type { VehicleFacts, Verdict } from "@/lib/pre-purchase";
import { loadBuyersCar } from "@/lib/pre-purchase-server";
import { BoughtCar } from "./bought-car";
import { AnimatedBackground } from "@/components/animated-background";
import { LinkMessage } from "@/components/link-message";
import { PhoneLink } from "@/components/phone-link";

export const metadata = { title: "Your vehicle check" };

// eVHC customer report (#497 Phase 5). Token-gated, no login — the
// /quote/[slug] recipe. Green items render read-only (the trust builder);
// amber/red findings show photos + the AI customer summary; priced findings
// drive the linked unified quote's per-item approval via ./actions.ts.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Org = { id: string; name: string; logo_url: string | null; primary_color: string | null; phone: string | null };

const REASON_COPY: Record<CheckVerifyReason, { title: string; body: string }> = {
  not_found: { title: "Report not found", body: "This link doesn't open a health check. Check you have the whole link, or contact the garage." },
  bad_token: { title: "Link not valid", body: "Check you have the whole link, or ask the garage for a new one." },
  wrong_status: { title: "Report unavailable", body: "This report isn't available yet. Contact the garage if you were expecting it." },
};

function formatGBP(n: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

export default async function CheckPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { slug } = await params;
  const { t: token } = await searchParams;

  const verify = await verifyCheckAccess(slug, token ?? null, ["sent"]);
  if (!verify.ok) {
    const { title, body } = REASON_COPY[verify.reason];
    return <LinkMessage title={title}>{body}</LinkMessage>;
  }

  const admin = createAdminClient();
  const { data } = await admin
    .from("inspections")
    .select(
      "id, sent_at, completed_at, pre_purchase, verdict, vehicle_facts, performed_by, job:jobs(odometer_miles, customer:customers(full_name), vehicle:vehicles(registration, make, model, year)), location:locations(name, address, organization:organizations!organization_id(id, name, logo_url, primary_color, phone)), items:inspection_items(id, section, label, rag, note, not_checked_reason, repair_estimate, customer_summary, sort_order, media:inspection_media(id, storage_path))",
    )
    .eq("id", verify.inspection.id)
    .maybeSingle();
  type Row = {
    id: string;
    sent_at: string | null;
    completed_at: string | null;
    pre_purchase: boolean;
    verdict: Verdict | null;
    vehicle_facts: VehicleFacts | null;
    performed_by: string | null;
    job: {
      odometer_miles: number | null;
      customer: { full_name: string | null } | null;
      vehicle: { registration: string | null; make: string | null; model: string | null; year: number | null } | null;
    } | null;
    location: { name: string; address: string | null; organization: Org | null } | null;
    items: {
      id: string;
      section: string;
      label: string;
      rag: string;
      note: string | null;
      not_checked_reason: string | null;
      repair_estimate: number | null;
      customer_summary: string | null;
      sort_order: number;
      media: { id: string; storage_path: string }[];
    }[];
  };
  const inspection = data as unknown as Row | null;
  if (!inspection) {
    return <LinkMessage title={REASON_COPY.not_found.title}>{REASON_COPY.not_found.body}</LinkMessage>;
  }

  const org = inspection.location?.organization ?? null;

  // View counter + audit. NB: supabase-js builders are lazy —
  // they only execute once .then() is called, so a bare `rpc(...)` would
  // silently never run.
  after(Promise.resolve(admin.rpc("inspections_increment_view", { p_id: inspection.id })).then(
    () => undefined,
    (err) => console.error("[check] view counter failed", err),
  ));
  after(logAudit({
    organizationId: org?.id ?? null,
    action: "inspection.view",
    entityType: "inspection",
    entityId: inspection.id,
    metadata: {},
  }));

  // Linked findings-quote (pending → interactive approval; anything else →
  // static banner). quote_items carry the inspection_item_id backlink.
  type QuoteInfo = {
    id: string;
    status: string;
    vat_rate: number;
    expires_at: string | null;
    responded_at: string | null;
    items: { id: string; inspection_item_id: string | null; unit_price: number; quantity: number; no_vat: boolean }[];
  } | null;
  let quote: QuoteInfo = null;
  if (verify.inspection.quote_id) {
    const { data: q } = await admin
      .from("quotes")
      .select("id, status, vat_rate, expires_at, responded_at, approved_item_ids")
      .eq("id", verify.inspection.quote_id)
      .maybeSingle();
    if (q) {
      const { data: qItems } = await admin
        .from("quote_items")
        .select("id, inspection_item_id, unit_price, quantity, no_vat")
        .eq("quote_id", (q as { id: string }).id);
      quote = {
        ...(q as { id: string; status: string; vat_rate: number; expires_at: string | null; responded_at: string | null }),
        items: (qItems ?? []) as NonNullable<QuoteInfo>["items"],
      };
    }
  }

  const items = inspection.items.slice().sort((a, b) => a.sort_order - b.sort_order);
  const red = items.filter((i) => i.rag === "red");
  const amber = items.filter((i) => i.rag === "amber");
  const green = items.filter((i) => i.rag === "green");
  const notChecked = items.filter((i) => i.rag === "not_checked");
  const advisories = items.filter((i) => i.rag === "red" || i.rag === "amber");

  const allPaths = advisories.flatMap((it) => it.media.map((m) => m.storage_path));
  const urlMap = await createInspectionReadUrls(allPaths);

  const priceByInspectionItem = new Map(
    (quote?.items ?? [])
      .filter((qi) => qi.inspection_item_id)
      .map((qi) => [qi.inspection_item_id!, { quoteItemId: qi.id, price: qi.quantity * qi.unit_price, noVat: qi.no_vat }]),
  );

  const garageName = org?.name ?? inspection.location?.name ?? "Your garage";
  const primary = org?.primary_color || "#22c55e";
  const customerName = inspection.job?.customer?.full_name?.split(" ")[0] ?? "there";
  const vehicle = inspection.job?.vehicle;
  const vehicleDesc = vehicle
    ? [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(" ") || vehicle.registration || "your vehicle"
    : "your vehicle";
  const checkedDate = inspection.sent_at
    ? new Date(inspection.sent_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    : null;

  const ragChip = (rag: string) =>
    rag === "red"
      ? { label: "Urgent", cls: "bg-red-500/15 text-red-400 border-red-500/30" }
      : { label: "Advisory", cls: "bg-amber-500/15 text-amber-300 border-amber-500/30" };

  if (inspection.pre_purchase && inspection.verdict) {
    const { data: performer } = inspection.performed_by
      ? await admin.auth.admin.getUserById(inspection.performed_by)
      : { data: null };
    const car = await loadBuyersCar(admin, inspection.id);
    return (
      <PrePurchaseReport
        boughtCar={
          car && (
            <BoughtCar
              slug={slug}
              token={token!}
              garageName={garageName}
              hasProblems={advisories.length > 0}
              bought={car.boughtAt ? { isTheirs: car.owner?.id === car.buyer.id, quoteWanted: car.quoteWanted } : null}
            />
          )
        }
        garage={{
          name: garageLabel({ orgName: garageName, locationName: inspection.location?.name ?? null, address: null }),
          address: inspection.location?.address ?? null,
          phone: org?.phone ?? null,
          logoUrl: org?.logo_url ?? null,
        }}
        customerName={inspection.job?.customer?.full_name ?? null}
        vehicle={[vehicle?.year, vehicle?.make, vehicle?.model].filter(Boolean).join(" ")}
        registration={vehicle?.registration ?? null}
        inspectedOn={(inspection.completed_at ?? inspection.sent_at ?? "").slice(0, 10)}
        inspector={(performer?.user?.user_metadata?.full_name as string | undefined)?.trim() || null}
        miles={inspection.job?.odometer_miles ?? null}
        verdict={inspection.verdict}
        facts={inspection.vehicle_facts}
        items={items.map(({ media, ...it }) => ({
          ...it,
          photos: media.map((m) => urlMap.get(m.storage_path)).filter((u): u is string => !!u),
        }))}
      />
    );
  }

  // Sections in first-appearance order, advisories first within the report.
  const sections = [...new Set(items.map((i) => i.section))];

  const pricedFindings: PricedFinding[] = advisories
    .filter((it) => priceByInspectionItem.has(it.id))
    .map((it) => ({
      inspectionItemId: it.id,
      quoteItemId: priceByInspectionItem.get(it.id)!.quoteItemId,
      noVat: priceByInspectionItem.get(it.id)!.noVat,
      label: it.label,
      price: priceByInspectionItem.get(it.id)!.price,
      rag: it.rag as "red" | "amber",
    }));

  return (
    <main className="dark relative min-h-screen w-full overflow-x-hidden bg-[#050c1a] text-white print:bg-white print:text-black">
      <AnimatedBackground brandColor={primary} />
      <header className="relative z-10 border-b border-white/10">
        <div className="max-w-2xl mx-auto px-4 py-4 flex items-center gap-3">
          {org?.logo_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={org.logo_url} alt={garageName} className="h-10 w-auto" />
          )}
          <div>
            <div className="text-sm font-semibold">{garageName}</div>
            {org?.phone && (
              <PhoneLink phone={org.phone} className="inline-block py-1 text-sm text-gray-300 underline" />
            )}
          </div>
        </div>
      </header>

      <div className="relative z-10 max-w-2xl mx-auto px-4 py-6 flex flex-col gap-6">
        <section>
          <div className="text-xs uppercase tracking-wide text-gray-400 mb-1">Vehicle health check</div>
          <h1 className="text-2xl font-bold">
            {vehicleDesc}
            {vehicle?.registration && <span className="ml-2 inline-block whitespace-nowrap align-middle rounded-[3px] border border-[#c9a435] bg-[#f4d35e] px-2 py-0.5 text-base font-mono text-[#0e1014]">{vehicle.registration}</span>}
          </h1>
          <p className="text-sm text-gray-300 mt-1">
            Hi {customerName}, here&apos;s what our technician found{checkedDate ? ` on ${checkedDate}` : ""}.{" "}
            {notChecked.length === 0
              ? "Every item was checked."
              : `${notChecked.length} item${notChecked.length === 1 ? "" : "s"} couldn't be checked and ${notChecked.length === 1 ? "is" : "are"} listed below.`}
          </p>
        </section>

        <section className="grid grid-cols-3 gap-3 text-center">
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
            <div className="text-2xl font-bold tabular-nums text-red-400">{red.length}</div>
            <div className="text-xs text-gray-400">Urgent</div>
          </div>
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
            <div className="text-2xl font-bold tabular-nums text-amber-400">{amber.length}</div>
            <div className="text-xs text-gray-400">Advisory</div>
          </div>
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
            <div className="text-2xl font-bold tabular-nums text-green-400">{green.length}</div>
            <div className="text-xs text-gray-400">Checked OK</div>
          </div>
        </section>

        {advisories.length > 0 && (
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">What needs attention</h2>
            {advisories.map((it) => {
              const chip = ragChip(it.rag);
              const priced = priceByInspectionItem.get(it.id);
              return (
                <article key={it.id} className="rounded-lg border border-white/10 bg-white/[0.03] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs text-gray-400">{it.section}</div>
                      <h3 className="text-sm font-semibold">{it.label}</h3>
                    </div>
                    <span className={`shrink-0 rounded-md border px-2 py-0.5 text-xs font-semibold ${chip.cls}`}>{chip.label}</span>
                  </div>
                  <p className="mt-2 text-sm whitespace-pre-wrap">{it.customer_summary?.trim() || it.note?.trim() || it.label}</p>
                  {it.media.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {it.media.map((m) => {
                        const src = urlMap.get(m.storage_path);
                        return src ? (
                          <a key={m.id} href={src} target="_blank" rel="noopener noreferrer">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={src} alt={`${it.label} photo`} className="h-24 w-24 rounded-md border object-cover" />
                          </a>
                        ) : null;
                      })}
                    </div>
                  )}
                  {priced && (
                    <p className="mt-3 text-sm font-semibold tabular-nums">
                      {formatGBP(priced.price)} <span className="font-normal text-gray-400">before VAT{quote?.status === "pending" && ", approve or decline below"}</span>
                    </p>
                  )}
                </article>
              );
            })}
          </section>
        )}

        {quote && (
          <CheckResponse
            slug={slug}
            token={token ?? ""}
            primaryColor={primary}
            quoteStatus={quote.status}
            respondedAt={quote.responded_at}
            expiresAt={quote.expires_at}
            vatRate={Number(quote.vat_rate)}
            findings={pricedFindings}
            garagePhone={org?.phone ?? null}
          />
        )}

        <section className="rounded-lg border border-white/10 bg-white/[0.03] overflow-hidden">
          <div className="px-4 py-2 bg-white/[0.03] border-b text-xs font-medium uppercase tracking-wide text-gray-400">
            Checked and OK ({green.length})
          </div>
          <ul className="divide-y">
            {sections.map((section) => {
              const greens = green.filter((i) => i.section === section);
              if (greens.length === 0) return null;
              return (
                <li key={section} className="px-4 py-2.5">
                  <div className="text-xs text-gray-400 mb-1">{section}</div>
                  <ul className="flex flex-col gap-1">
                    {greens.map((i) => (
                      <li key={i.id} className="flex items-center gap-2 text-sm">
                        <Check className="h-4 w-4 shrink-0 text-green-400" aria-hidden /> {i.label}
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        </section>

        {notChecked.length > 0 && (
          <section className="overflow-hidden rounded-lg border border-white/10 bg-white/[0.03]">
            <h2 className="border-b bg-white/[0.03] px-4 py-2 text-sm font-medium text-gray-300">
              Not checked ({notChecked.length})
            </h2>
            <ul className="divide-y">
              {notChecked.map((i) => (
                <li key={i.id} className="px-4 py-2.5 text-sm">
                  {i.label}
                  {i.not_checked_reason && <span className="block text-gray-400">{i.not_checked_reason}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="text-center text-xs text-gray-400">
          Questions about this report? Contact {garageName}
          {org?.phone ? (
            <>
              {" "}on <PhoneLink phone={org.phone} className="whitespace-nowrap underline" />
            </>
          ) : null}
          .
        </p>
      </div>
    </main>
  );
}
