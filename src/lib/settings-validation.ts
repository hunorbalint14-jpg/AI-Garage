// Pure validation for settings that more than one surface writes: the Settings
// forms and the setup copilot (#setup-copilot). Kept free of server-only
// imports so it can be unit-tested and shared with client code.

import type { WeeklyHours } from "@/lib/business-hours";
import { isLikelyUkVatNumber } from "@/lib/vat";

export const BUSINESS_STRUCTURES = ["sole_trader", "partnership", "limited_company"] as const;
export type BusinessStructure = (typeof BUSINESS_STRUCTURES)[number];

export const BUSINESS_STRUCTURE_LABELS: Record<BusinessStructure, string> = {
  sole_trader: "Sole trader",
  partnership: "Partnership",
  limited_company: "Limited company",
};

export function isBusinessStructure(v: unknown): v is BusinessStructure {
  return typeof v === "string" && (BUSINESS_STRUCTURES as readonly string[]).includes(v);
}

export type VatRegistration = {
  vatRegistered: boolean;
  vatNumber: string | null;
  businessStructure: BusinessStructure | null;
};

// Normalise + validate. A VAT number only survives when registered; a wrong
// number on invoices is a legal problem, so the format check is enforced.
/** Companies House details of a company or LLP. */
export type CompanyDetails = { companyNumber: string; legalName: string; registeredOffice: string };

export function normaliseVatRegistration(
  input: { vatRegistered: boolean; vatNumber?: string | null; businessStructure?: string | null },
): { error: string } | { value: VatRegistration } {
  // Store one canonical form (GB123456789) however it was typed: it prints on
  // invoices and is matched against HMRC records.
  const compact = (input.vatNumber ?? "").toUpperCase().replace(/\s/g, "");
  const raw = /^\d/.test(compact) ? `GB${compact}` : compact;
  const vatNumber = input.vatRegistered && raw ? raw.slice(0, 20) : null;
  if (vatNumber && !isLikelyUkVatNumber(vatNumber)) {
    return { error: "That doesn't look like a UK VAT number (e.g. GB123456789)." };
  }
  const structure = (input.businessStructure ?? "").trim();
  return {
    value: {
      vatRegistered: input.vatRegistered,
      vatNumber,
      businessStructure: isBusinessStructure(structure) ? structure : null,
    },
  };
}

// Validate a weekday → {open, close} (minutes from midnight) object. Returns
// null on anything malformed or when no day is open.
export function normaliseWeeklyHours(parsed: unknown): WeeklyHours | null {
  if (!parsed || typeof parsed !== "object") return null;
  const out: WeeklyHours = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    const wd = Number(k);
    const open = (v as { open?: unknown })?.open;
    const close = (v as { close?: unknown })?.close;
    if (
      Number.isInteger(wd) && wd >= 0 && wd <= 6 &&
      Number.isInteger(open) && Number.isInteger(close) &&
      (open as number) >= 0 && (close as number) <= 1440 && (open as number) < (close as number)
    ) {
      out[wd] = { open: open as number, close: close as number };
    }
  }
  return Object.keys(out).length === 0 ? null : out;
}

// The legacy scalar columns are a coarse mirror (week's min-open hour /
// max-close hour) that the dashboard_stats RPC still reads.
export function hoursMirror(weekly: WeeklyHours): { start: number; end: number } {
  const days = Object.values(weekly);
  return {
    start: Math.floor(Math.min(...days.map((h) => h.open)) / 60),
    end: Math.ceil(Math.max(...days.map((h) => h.close)) / 60),
  };
}
