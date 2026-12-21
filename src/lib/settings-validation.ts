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

// ---------------------------------------------------------------------------
// Pricing policies (Settings → Payments & Quotes and Costing, and the setup
// copilot). Each takes a number or numeric text and returns the stored value.
// ---------------------------------------------------------------------------

function toNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/^£\s*/, "").replace(/%$/, "").replace(/,/g, "").trim();
  if (t === "" || !/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export const MAX_NO_SHOW_FEE_POUNDS = 100;
export const MAX_LABOUR_RATE = 1000;
export const MAX_PARTS_MARKUP_PCT = 300;
export const MAX_DEPOSIT_MIN_TOTAL = 100_000;

/** Deposit taken when a customer accepts a quote online: percent of the quote, 0 = none. */
export function normaliseDepositPct(v: unknown): { error: string } | { value: number } {
  const n = toNumber(v);
  if (n === null || n < 0 || n > 100) return { error: "Deposit must be between 0 and 100." };
  return { value: round2(n) };
}

/** Smallest quote (£ inc VAT) a deposit applies to. Blank or 0 = every quote, stored as null. */
export function normaliseDepositMinTotal(v: unknown): { error: string } | { value: number | null } {
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return { value: null };
  const n = toNumber(v);
  if (n === null || n < 0 || n > MAX_DEPOSIT_MIN_TOTAL) {
    return { error: `The smallest quote for a deposit must be between £0 and £${MAX_DEPOSIT_MIN_TOTAL.toLocaleString("en-GB")}.` };
  }
  return { value: round2(n) || null };
}

/** No-show fee in pounds → pence. 0 turns the card-save step off. Capped: a fee, not a fine. */
export function normaliseNoShowFee(v: unknown): { error: string } | { value: number } {
  const n = toNumber(v);
  if (n === null || n < 0 || n > MAX_NO_SHOW_FEE_POUNDS) return { error: `Fee must be between £0 and £${MAX_NO_SHOW_FEE_POUNDS}.` };
  return { value: Math.round(n * 100) };
}

/** How long a quote stays open, in whole days. */
export function normaliseQuoteValidityDays(v: unknown): { error: string } | { value: number } {
  const n = toNumber(v);
  if (n === null || !Number.isInteger(n) || n < 1 || n > 365) return { error: "Validity must be an integer between 1 and 365." };
  return { value: n };
}

/** An hourly rate in pounds (labour charge-out or cost), 2dp. */
export function normaliseHourlyRate(v: unknown): { error: string } | { value: number } {
  const n = toNumber(v);
  if (n === null || n < 0 || n > MAX_LABOUR_RATE) return { error: `Rate must be between £0 and £${MAX_LABOUR_RATE} an hour.` };
  return { value: round2(n) };
}

/** A flat parts markup on cost, as a whole percent (50 = cost × 1.5). */
export function normalisePartsMarkupPct(v: unknown): { error: string } | { value: number } {
  const n = toNumber(v);
  if (n === null || !Number.isInteger(n) || n < 0 || n > MAX_PARTS_MARKUP_PCT) {
    return { error: `Parts markup must be a whole percent from 0 to ${MAX_PARTS_MARKUP_PCT}.` };
  }
  return { value: n };
}
