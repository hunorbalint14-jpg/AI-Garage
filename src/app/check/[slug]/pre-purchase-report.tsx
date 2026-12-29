import { VehicleFactsList } from "@/components/vehicle-facts-list";
import { VERDICTS, type VehicleFacts, type Verdict } from "@/lib/pre-purchase";
import { PrintButton } from "./print-button";

// The report for someone thinking of buying a car. Same link and data as the
// health check report (page.tsx), but it has to say what was not checked, and
// there is no work to approve because the car isn't theirs.
//
// Buyers print it: dark on screen like every customer page (not-print:), dark on white on paper.

export type ReportItem = {
  id: string;
  section: string;
  label: string;
  rag: string;
  note: string | null;
  customer_summary: string | null;
  not_checked_reason: string | null;
  repair_estimate: number | null;
  photos: string[];
};

const VERDICT_STYLE: Record<Verdict, string> = {
  no_major_problems: "border-green-300 bg-green-50 text-green-900 not-print:border-green-500/30 not-print:bg-green-500/10 not-print:text-green-400",
  negotiate: "border-amber-300 bg-amber-50 text-amber-900 not-print:border-amber-500/30 not-print:bg-amber-500/10 not-print:text-amber-300",
  serious_problems: "border-red-300 bg-red-50 text-red-900 not-print:border-red-500/30 not-print:bg-red-500/10 not-print:text-red-400",
};

const gbp = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 }).format(n);

export function PrePurchaseReport({
  garage,
  customerName,
  vehicle,
  registration,
  inspectedOn,
  inspector,
  miles,
  verdict,
  facts,
  items,
  boughtCar,
}: {
  garage: { name: string; address: string | null; phone: string | null; logoUrl: string | null };
  customerName: string | null;
  /** Empty when we only know the registration. */
  vehicle: string;
  registration: string | null;
  /** YYYY-MM-DD */
  inspectedOn: string;
  inspector: string | null;
  miles: number | null;
  verdict: Verdict;
  facts: VehicleFacts | null;
  items: ReportItem[];
  boughtCar: React.ReactNode;
}) {
  const problems = [...items.filter((i) => i.rag === "red"), ...items.filter((i) => i.rag === "amber")];
  const ok = items.filter((i) => i.rag === "green");
  const notChecked = items.filter((i) => i.rag === "not_checked");
  const costed = problems.filter((i) => i.repair_estimate !== null);
  const total = costed.reduce((sum, i) => sum + Number(i.repair_estimate), 0);
  const uncosted = problems.length - costed.length;
  const date = new Date(inspectedOn).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const muted = "text-slate-500 not-print:text-gray-400";
  const box = "rounded-lg border bg-white p-4 not-print:border-white/10 not-print:bg-white/[0.03]";
  const card = `${box} print:break-inside-avoid`;

  return (
    <main className="min-h-screen w-full bg-white text-slate-900 not-print:bg-[#0b0d11] not-print:text-white">
      <header className="border-b not-print:border-white/10">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-4">
          {garage.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={garage.logoUrl} alt="" className="h-10 w-auto" />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">{garage.name}</div>
            <div className={`text-xs ${muted}`}>
              {garage.address}
              {garage.address && garage.phone && " · "}
              {garage.phone && <a href={`tel:${garage.phone}`}>{garage.phone}</a>}
            </div>
          </div>
          <PrintButton />
        </div>
      </header>

      <div className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-6">
        <section>
          <div className={`mb-1 text-xs uppercase tracking-wide ${muted}`}>Pre-purchase inspection</div>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold">
            {vehicle}
            {registration && (
              <span className="rounded-[3px] border border-[#c9a435] bg-[#f4d35e] px-2 py-0.5 font-mono text-base text-[#0e1014] [print-color-adjust:exact]">
                {registration}
              </span>
            )}
          </h1>
          <p className="mt-1 text-sm text-slate-600 not-print:text-gray-300">
            Inspected on {date}
            {inspector && ` by ${inspector}`}
            {customerName && ` for ${customerName}`}.
          </p>
        </section>

        <section className={`rounded-lg border p-5 [print-color-adjust:exact] ${VERDICT_STYLE[verdict]}`}>
          <h2 className="text-xl font-bold">{VERDICTS[verdict].label}</h2>
          <p className="mt-1 text-sm">{VERDICTS[verdict].description}</p>
          <p className="mt-3 text-sm">
            {problems.length} problem{problems.length === 1 ? "" : "s"} found, {ok.length} item{ok.length === 1 ? "" : "s"} OK, {notChecked.length} not checked.
            {costed.length > 0 && (
              <>
                {" "}
                <strong>
                  About {gbp(total)} to put right
                </strong>
                , including VAT
                {uncosted > 0 && `, plus ${uncosted} problem${uncosted === 1 ? "" : "s"} we haven't priced`}.
              </>
            )}
          </p>
        </section>

        {boughtCar}

        {problems.length > 0 && (
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">Problems we found</h2>
            {problems.map((it) => (
              <article key={it.id} className={card}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className={`text-xs ${muted}`}>{it.section}</div>
                    <h3 className="text-sm font-semibold">{it.label}</h3>
                  </div>
                  <span
                    className={`shrink-0 rounded-md border px-2 py-0.5 text-xs font-semibold ${
                      it.rag === "red"
                        ? "border-red-200 bg-red-100 text-red-700 not-print:border-red-500/30 not-print:bg-red-500/15 not-print:text-red-400"
                        : "border-amber-200 bg-amber-100 text-amber-800 not-print:border-amber-500/30 not-print:bg-amber-500/15 not-print:text-amber-300"
                    }`}
                  >
                    {it.rag === "red" ? "Urgent" : "Advisory"}
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm">{it.customer_summary?.trim() || it.note?.trim() || it.label}</p>
                {it.photos.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {it.photos.map((src) => (
                      <a key={src} href={src} target="_blank" rel="noopener noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={src} alt={`${it.label} photo`} className="h-24 w-24 rounded-md border object-cover not-print:border-white/10 print:h-40 print:w-40" />
                      </a>
                    ))}
                  </div>
                )}
                {it.repair_estimate !== null && (
                  <p className="mt-3 text-sm font-semibold">About {gbp(Number(it.repair_estimate))} to put right</p>
                )}
              </article>
            ))}
            {costed.length > 0 && (
              <p className={`text-xs ${muted}`}>Costs are rough guides including VAT, not a quote. The final price can be higher or lower.</p>
            )}
          </section>
        )}

        {notChecked.length > 0 && (
          <section className={card}>
            <h2 className="text-lg font-semibold">What we couldn&apos;t check</h2>
            <ul className="mt-2 flex flex-col gap-2 text-sm">
              {notChecked.map((it) => (
                <li key={it.id}>
                  {it.label}: <span className="text-slate-600 not-print:text-gray-300">{it.not_checked_reason}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className={box}>
          <h2 className="mb-3 text-lg font-semibold">MOT, mileage and recalls</h2>
          <VehicleFactsList facts={facts} miles={miles} inspectedOn={inspectedOn} />
        </section>

        {ok.length > 0 && (
          <section className={box}>
            <h2 className="text-lg font-semibold">Checked and OK</h2>
            {[...new Set(ok.map((i) => i.section))].map((section) => (
              <div key={section} className="mt-3 print:break-inside-avoid">
                <h3 className={`text-xs ${muted}`}>{section}</h3>
                <ul className="mt-1 flex flex-col gap-1 text-sm">
                  {ok
                    .filter((i) => i.section === section)
                    .map((i) => (
                      <li key={i.id} className="flex gap-2">
                        <span aria-hidden className="text-green-600 not-print:text-green-400">✓</span> {i.label}
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </section>
        )}

        <section className={card}>
          <h2 className="text-lg font-semibold">What this inspection doesn&apos;t cover</h2>
          <p className="mt-2 text-sm">
            We haven&apos;t checked whether the car has unpaid finance, has been stolen or has been written off. Get a vehicle history check
            before you pay.
          </p>
          <p className="mt-2 text-sm text-slate-600 not-print:text-gray-300">
            This report describes what we could see and test on {date}, without taking the car apart. It isn&apos;t a guarantee, and faults can
            appear later.
          </p>
        </section>
      </div>
    </main>
  );
}
