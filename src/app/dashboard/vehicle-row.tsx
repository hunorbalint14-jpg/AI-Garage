"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { dueUrgency } from "@/lib/customer-insights";
import { dueLabel } from "@/lib/dashboard";

// Condensed vehicle row (UX review §1g): plate + name + ONE status chip;
// the old six-tile date grid lives behind the expander.

type Vehicle = {
  id: string;
  registration: string;
  make: string | null;
  model: string | null;
  year: number | null;
  mot_expiry: string | null;
  service_due: string | null;
  tax_due_date: string | null;
};

function dueDays(d: string | null): number | null {
  if (!d) return null;
  return Math.ceil((new Date(d).getTime() - Date.now()) / 86_400_000);
}

function formatDate(d: string | null) {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

const DUE_CLASS = { red: "text-red-400", amber: "text-amber-400", none: "text-gray-400" };
const CHIP_CLASS = {
  red: "bg-red-500/20 text-red-400",
  amber: "bg-amber-500/20 text-amber-400",
  none: "bg-green-500/20 text-green-400",
};

export function VehicleRow({ vehicle }: { vehicle: Vehicle }) {
  const [open, setOpen] = useState(false);
  const name = [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(" ") || "Vehicle";

  const parts: string[] = [];
  const mot = dueDays(vehicle.mot_expiry);
  const tax = dueDays(vehicle.tax_due_date);
  const svc = dueDays(vehicle.service_due);
  if (mot !== null && mot <= 30) parts.push(mot < 0 ? "MOT overdue" : `MOT ${dueLabel(mot)}`);
  if (tax !== null && tax <= 30) parts.push(tax < 0 ? "Tax overdue" : `Tax ${dueLabel(tax)}`);
  if (svc !== null && svc <= 30) parts.push(svc < 0 ? "Service overdue" : `Service ${dueLabel(svc)}`);
  const known = [mot, tax, svc].filter((d) => d !== null);
  const urgency = dueUrgency(known.length ? Math.min(...known) : null);
  // No dates on file is not the same as nothing due.
  if (known.length === 0) parts.push("No dates yet");

  return (
    <div className="rounded-[14px] border border-white/10 bg-white/[0.03] backdrop-blur-sm">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
      >
        <span className="whitespace-nowrap rounded-[3px] border border-[#c9a435] bg-[#f4d35e] px-[7px] py-0.5 font-mono text-xs font-bold tracking-[0.06em] text-[#0e1014]">
          {vehicle.registration}
        </span>
        <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:justify-between">
          <span className="max-w-full truncate text-sm text-gray-200">{name}</span>
          <span
            className={`rounded-xl px-2.5 py-0.5 text-xs font-semibold ${known.length ? CHIP_CLASS[urgency] : "bg-white/10 text-gray-300"}`}
          >
            {parts.join(" · ") || "Nothing due"}
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div className="border-t border-white/10 px-4 pb-4 pt-3">
          <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
            {(
              [
                ["MOT expiry", vehicle.mot_expiry, mot],
                ["Service due", vehicle.service_due, svc],
                ["Road tax due", vehicle.tax_due_date, tax],
              ] as const
            ).map(([label, date, days]) => (
              <div key={label} className="rounded-xl bg-white/5 p-3">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-gray-400">{label}</p>
                <p className="font-semibold">{formatDate(date)}</p>
                {days !== null && (
                  <p className={`mt-1 text-xs font-medium ${DUE_CLASS[dueUrgency(days)]}`}>
                    {dueLabel(days)}
                  </p>
                )}
              </div>
            ))}
          </div>
          <Link
            href={`/dashboard/mot/${vehicle.id}`}
            className="mt-3 inline-block py-1 text-sm font-semibold text-gray-400 underline transition-colors hover:text-white"
          >
            View full MOT history →
          </Link>
        </div>
      )}
    </div>
  );
}
