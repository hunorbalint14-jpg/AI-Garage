import { mileageDrops, type VehicleFacts } from "@/lib/pre-purchase";

const fmtDate = (d: string) =>
  new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtMiles = (n: number) => `${n.toLocaleString("en-GB")} miles`;

// What the official records say about a car someone is thinking of buying.
// Shown to the mechanic during the inspection and to the buyer in the report.
export function VehicleFactsList({
  facts,
  miles,
  inspectedOn,
}: {
  facts: VehicleFacts | null;
  /** Odometer at the inspection. */
  miles: number | null;
  /** YYYY-MM-DD */
  inspectedOn: string;
}) {
  const mot = facts?.mot ?? null;
  const drops = mileageDrops([...(mot?.tests ?? []), { date: inspectedOn, miles }]);
  const readings = (mot?.tests ?? []).filter((t) => t.miles !== null).length + (miles === null ? 0 : 1);
  const recall = facts?.outstandingRecall ?? null;

  const rows: { label: string; value: string; warn?: boolean }[] = [
    { label: "Mileage at the inspection", value: miles === null ? "Not recorded" : fmtMiles(miles) },
    {
      label: "MOT",
      value: !mot
        ? "We couldn't get the MOT record. Check it free at gov.uk/check-mot-history."
        : mot.expiry
          ? `${mot.expiry < inspectedOn ? "Ran out on" : "Valid until"} ${fmtDate(mot.expiry)}`
          : mot.tests.length > 0
            ? "No current pass on record"
            : "No tests on record. Cars usually need their first MOT at three years old.",
      warn: !!mot && mot.tests.length > 0 && (!mot.expiry || mot.expiry < inspectedOn),
    },
    {
      label: "Mileage history",
      value:
        drops.length > 0
          ? drops
              .map((d) => `Fell from ${fmtMiles(d.from.miles)} (${fmtDate(d.from.date)}) to ${fmtMiles(d.to.miles)} (${fmtDate(d.to.date)}).`)
              .join(" ") + " Ask the seller why."
          : readings > 1
            ? "Goes up at every reading we have"
            : "Not enough readings to compare",
      warn: drops.length > 0,
    },
    {
      label: "Safety recalls",
      value: recall === null ? "We couldn't find out. Check with the maker." : recall ? "There's a recall that hasn't been done" : "None outstanding",
      warn: recall === true,
    },
  ];

  return (
    <div className="flex flex-col gap-4 text-sm">
      <dl className="flex flex-col gap-2">
        {rows.map((r) => (
          <div key={r.label} className="flex flex-col sm:flex-row sm:gap-3">
            <dt className="shrink-0 opacity-70 sm:w-48">{r.label}</dt>
            <dd className={r.warn ? "font-semibold text-red-400 print:text-red-600" : ""}>{r.value}</dd>
          </div>
        ))}
      </dl>
      {mot && mot.tests.length > 0 && (
        <ul className="flex flex-col gap-3 border-t border-current/15 pt-3">
          {mot.tests.map((t, i) => (
            <li key={`${t.date}-${i}`} className="break-inside-avoid">
              <p>
                {fmtDate(t.date)} · <span className="font-semibold">{t.result === "PASSED" ? "Pass" : "Fail"}</span>
                {t.miles !== null && ` · ${fmtMiles(t.miles)}`}
              </p>
              {t.defects.length > 0 && (
                <ul className="ml-4 list-disc opacity-80">
                  {t.defects.map((d, j) => (
                    <li key={j}>
                      {d.text} ({d.type.toLowerCase()})
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
