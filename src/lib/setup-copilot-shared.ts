// Setup copilot (first-run chat on /staff/onboarding) — the client-safe half:
// proposal types, risk tiers, tool-input parsing and the card text. No
// server-only imports: the chat component renders cards from these types, and
// everything here is unit-tested without a database or the Claude API.
//
// The copilot never writes on its own. Each tool call becomes a Proposal. The
// tier decides what happens next:
//   auto    — applied straight away and shown with Undo. Only while the branch
//             is prelive, so nothing reaches a customer before Go live.
//   confirm — waits for the owner's Apply. Legal/tax details (printed on
//             invoices) are always here, and every kind is once the branch is live.

import {
  WEEKDAY_FULL,
  WEEKDAY_ORDER,
  formatDayHours,
  type WeeklyHours,
} from "@/lib/business-hours";
import {
  normaliseWeeklyHours,
  normaliseVatRegistration,
  normaliseDepositPct,
  normaliseNoShowFee,
  normaliseQuoteValidityDays,
  normaliseHourlyRate,
  normalisePartsMarkupPct,
  BUSINESS_STRUCTURE_LABELS,
  type CompanyDetails,
  type VatRegistration,
} from "@/lib/settings-validation";
import { coerceAiProfileAnswers, type AiProfileAnswers } from "@/lib/ai-profile-shared";
import type { SetupQuestion } from "@/lib/setup-copilot-questions";
import { getServiceTemplate } from "@/lib/service-templates";
import { isVatTreatment, type VatTreatment } from "@/lib/vat";

export type ProposalKind = "business_details" | "opening_hours" | "bays" | "mot_arrangement" | "ai_profile" | "services" | "policies";
export type ProposalTier = "auto" | "confirm";
export type ProposalStatus = "pending" | "applied" | "dismissed" | "undone";

export const BASE_TIER: Record<ProposalKind, ProposalTier> = {
  business_details: "confirm",
  opening_hours: "auto",
  bays: "auto",
  mot_arrangement: "auto",
  ai_profile: "auto",
  // Prices reach customers (booking page, quotes, invoices): always the owner's Apply.
  services: "confirm",
  // Deposits, fees and rates are money the customer pays: always the owner's Apply.
  policies: "confirm",
};

/** Live branches confirm everything: hours and bays then shape real bookings. */
export function tierFor(kind: ProposalKind, branchLive: boolean): ProposalTier {
  return branchLive ? "confirm" : BASE_TIER[kind];
}

export type ProposalPayload =
  | {
      kind: "business_details";
      value: VatRegistration;
      /** From a Companies House lookup. Absent = leave the saved company details alone. */
      company?: CompanyDetails;
      /** What HMRC said about the VAT number, shown on the card. */
      vatCheck?: VatCheckSummary;
    }
  | { kind: "opening_hours"; weekly: WeeklyHours }
  | { kind: "bays"; names: string[] }
  | { kind: "mot_arrangement"; motSubcontracted: boolean }
  | { kind: "ai_profile"; answers: Partial<AiProfileAnswers> }
  | {
      kind: "services";
      /** Whether the prices include VAT. Null when the garage isn't VAT registered (stored as included). */
      pricesIncludeVat: boolean | null;
      items: ServiceDraft[];
    }
  | { kind: "policies"; values: PricingPolicies };

/**
 * Pricing and quote policies the owner answered. Only the ones they gave are
 * present; applying leaves the rest alone.
 */
export type PricingPolicies = {
  /** What a customer pays per hour of labour, £ before VAT. */
  labourRate?: number;
  /** Flat markup on parts cost, whole percent (50 = cost × 1.5). */
  partsMarkupPct?: number;
  /** Deposit on quotes accepted online, percent of the quote. 0 = none. */
  depositPct?: number;
  /** Charged when a customer doesn't turn up, in pence. 0 = none. */
  noShowFeePence?: number;
  /** Days a quote stays open. */
  quoteValidityDays?: number;
};

/** One row of a proposed price list. price null = quoted per job / still to add. */
export type ServiceDraft = {
  name: string;
  category: string;
  price: number | null;
  durationMinutes: number;
  vatTreatment: VatTreatment;
  hint?: string;
};

export type VatCheckSummary =
  | { status: "registered"; name: string; postcode: string | null }
  | { status: "not_found" }
  | { status: "unavailable" };

export type ProposalCard = { title: string; lines: { label: string; value: string }[] };

export type Proposal = {
  id: string;
  kind: ProposalKind;
  tier: ProposalTier;
  status: ProposalStatus;
  payload: ProposalPayload;
  card: ProposalCard;
  /** What an undo restores. Set when applied. */
  before?: unknown;
  error?: string;
  createdAt: string;
};

export type TranscriptEntry = {
  role: "owner" | "copilot";
  text: string;
  proposalIds?: string[];
  /** The copilot called finish_setup on this turn. */
  finished?: boolean;
  /** A question with tappable answers that ended this turn. */
  question?: SetupQuestion;
};

// ---------------------------------------------------------------------------
// Tool input → payload. Anything invalid returns an error string that goes
// back to the model as an is_error tool result, so it can ask again.
// ---------------------------------------------------------------------------

const DAY_NAMES: Record<string, number> = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
};

/** "08:00" / "8:30" / "17:30" → minutes from midnight; "24:00" allowed as close. */
export function parseClock(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = v.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59 || h > 24 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
}

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

export const PROPOSAL_TOOL_KINDS: Record<string, ProposalKind> = {
  propose_business_details: "business_details",
  set_opening_hours: "opening_hours",
  add_bays: "bays",
  set_mot_arrangement: "mot_arrangement",
  update_ai_profile: "ai_profile",
  propose_services: "services",
  propose_policies: "policies",
};

/** Categories the Services page offers, lower-case as stored. */
export const SERVICE_CATEGORIES = [
  "mot", "servicing", "brakes", "tyres", "exhausts", "clutch & gearbox",
  "electrics", "air conditioning", "diagnostics", "bodywork", "general",
] as const;

export const MAX_SERVICE_PRICE = 100_000;
const MAX_SERVICES_PER_CARD = 20;

/**
 * A price as the model or the owner gave it: a number, or text like "£180",
 * "180.00" or "1,250". Blank / null = no price (quoted per job).
 */
export function parsePrice(v: unknown): { price: number | null } | { error: string } {
  if (v === null || v === undefined) return { price: null };
  let n: number;
  if (typeof v === "number") n = v;
  else if (typeof v === "string") {
    const t = v.trim().replace(/^£\s*/, "").replace(/,/g, "");
    if (t === "") return { price: null };
    if (!/^\d+(\.\d{1,2})?$/.test(t)) return { error: `"${v}" isn't a price. Use pounds, e.g. 180 or 54.85.` };
    n = Number(t);
  } else return { error: "Prices must be numbers in pounds." };
  if (!Number.isFinite(n) || n < 0 || n > MAX_SERVICE_PRICE) return { error: `Prices must be between £0 and £${MAX_SERVICE_PRICE.toLocaleString("en-GB")}.` };
  return { price: Math.round(n * 100) / 100 };
}

function parseServiceItem(raw: unknown, i: number): { error: string } | { item: ServiceDraft } {
  const row = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const templateId = str(row.template_id, 40);
  const template = templateId && templateId !== "custom" ? getServiceTemplate(templateId) : null;
  if (templateId && templateId !== "custom" && !template) return { error: `Service ${i + 1}: unknown template_id "${templateId}".` };
  const name = str(row.name, 80) || template?.name || "";
  if (!name) return { error: `Service ${i + 1}: a custom service needs a name.` };
  const categoryRaw = str(row.category, 40).toLowerCase();
  const category = (SERVICE_CATEGORIES as readonly string[]).includes(categoryRaw) ? categoryRaw : template?.category ?? "general";
  const price = parsePrice(row.price);
  if ("error" in price) return { error: `${name}: ${price.error}` };
  let durationMinutes: number = template?.durationMinutes ?? 60;
  if (row.duration_minutes !== undefined && row.duration_minutes !== null) {
    const d = row.duration_minutes;
    if (typeof d !== "number" || !Number.isInteger(d) || d < 5 || d > 1440) return { error: `${name}: duration_minutes must be a whole number from 5 to 1440.` };
    durationMinutes = d;
  }
  const vatTreatment: VatTreatment = template?.vatTreatment ?? (isVatTreatment(row.vat_treatment) ? row.vat_treatment : "standard");
  return { item: { name, category, price: price.price, durationMinutes, vatTreatment, ...(template?.hint ? { hint: template.hint } : {}) } };
}

/**
 * The owner's changes on a price-list card before Apply: a price (text from
 * the box) and whether to keep each row, in card order. At least one row must
 * stay. Returns the payload that gets saved.
 */
export function applyServiceEdits(
  payload: Extract<ProposalPayload, { kind: "services" }>,
  edits: unknown,
): { error: string } | { payload: Extract<ProposalPayload, { kind: "services" }> } {
  const rows = Array.isArray((edits as { rows?: unknown } | null)?.rows) ? ((edits as { rows: unknown[] }).rows) : null;
  if (!rows || rows.length !== payload.items.length) return { error: "The price list changed. Reload and try again." };
  const items: ServiceDraft[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = (rows[i] && typeof rows[i] === "object" ? rows[i] : {}) as Record<string, unknown>;
    if (r.include === false) continue;
    const price = parsePrice(r.price);
    if ("error" in price) return { error: `${payload.items[i].name}: ${price.error}` };
    items.push({ ...payload.items[i], price: price.price });
  }
  if (items.length === 0) return { error: "Keep at least one service, or dismiss the card." };
  return { payload: { ...payload, items } };
}

export function parseProposalInput(toolName: string, input: unknown): { error: string } | { payload: ProposalPayload } {
  const kind = PROPOSAL_TOOL_KINDS[toolName];
  if (!kind) return { error: `Unknown tool ${toolName}.` };
  const r = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;

  switch (kind) {
    case "business_details": {
      if (typeof r.vat_registered !== "boolean") return { error: "vat_registered must be true or false." };
      const vat = normaliseVatRegistration({
        vatRegistered: r.vat_registered,
        vatNumber: typeof r.vat_number === "string" ? r.vat_number : null,
        businessStructure: typeof r.business_structure === "string" ? r.business_structure : null,
      });
      if ("error" in vat) return vat;
      if (!vat.value.businessStructure) {
        return { error: "business_structure must be sole_trader, partnership or limited_company." };
      }
      return { payload: { kind, value: vat.value } };
    }
    case "opening_hours": {
      if (!Array.isArray(r.days) || r.days.length === 0) return { error: "Give at least one open day." };
      const raw: Record<number, { open: number | null; close: number | null }> = {};
      for (const d of r.days) {
        const row = (d && typeof d === "object" ? d : {}) as Record<string, unknown>;
        const wd = DAY_NAMES[str(row.day, 12).toLowerCase()];
        if (wd === undefined) return { error: `Unknown day "${String(row.day)}". Use monday … sunday.` };
        if (wd in raw) return { error: `${WEEKDAY_FULL[wd]} is listed twice.` };
        raw[wd] = { open: parseClock(row.open), close: parseClock(row.close) };
      }
      for (const [wd, h] of Object.entries(raw)) {
        if (h.open === null || h.close === null || h.open >= h.close) {
          return { error: `${WEEKDAY_FULL[Number(wd)]} needs an opening time before its closing time, as HH:MM.` };
        }
      }
      const weekly = normaliseWeeklyHours(raw);
      if (!weekly) return { error: "Those hours aren't valid." };
      return { payload: { kind, weekly } };
    }
    case "bays": {
      const count = typeof r.count === "number" && Number.isInteger(r.count) ? r.count : NaN;
      if (!(count >= 1 && count <= 20)) return { error: "count must be a whole number from 1 to 20." };
      const given = Array.isArray(r.names) ? r.names.map((n) => str(n, 40)).filter(Boolean) : [];
      const names = Array.from({ length: count }, (_, i) => given[i] || `Bay ${i + 1}`);
      return { payload: { kind, names } };
    }
    case "mot_arrangement": {
      if (typeof r.mot_subcontracted !== "boolean") return { error: "mot_subcontracted must be true or false." };
      return { payload: { kind, motSubcontracted: r.mot_subcontracted } };
    }
    case "ai_profile": {
      // Only keys the model actually sent are kept, coerced to the survey's
      // shapes; apply merges them over the saved profile.
      const coerced = coerceAiProfileAnswers(r);
      const answers: Partial<AiProfileAnswers> = {};
      for (const key of Object.keys(coerced) as (keyof AiProfileAnswers)[]) {
        if (key in r) (answers as Record<string, unknown>)[key] = coerced[key];
      }
      if (Object.keys(answers).length === 0) return { error: "Send at least one profile field." };
      return { payload: { kind, answers } };
    }
    case "policies": {
      const values: PricingPolicies = {};
      const fields: [string, keyof PricingPolicies, (v: unknown) => { error: string } | { value: number }][] = [
        ["labour_rate", "labourRate", normaliseHourlyRate],
        ["parts_markup_pct", "partsMarkupPct", normalisePartsMarkupPct],
        ["deposit_pct", "depositPct", normaliseDepositPct],
        ["no_show_fee", "noShowFeePence", normaliseNoShowFee],
        ["quote_validity_days", "quoteValidityDays", normaliseQuoteValidityDays],
      ];
      for (const [field, key, normalise] of fields) {
        if (r[field] === undefined || r[field] === null) continue;
        const v = normalise(r[field]);
        if ("error" in v) return { error: `${field}: ${v.error}` };
        values[key] = v.value;
      }
      if (Object.keys(values).length === 0) return { error: "Send at least one policy the owner answered." };
      return { payload: { kind, values } };
    }
    case "services": {
      if (!Array.isArray(r.services) || r.services.length === 0) return { error: "Give at least one service." };
      if (r.services.length > MAX_SERVICES_PER_CARD) return { error: `Up to ${MAX_SERVICES_PER_CARD} services per card.` };
      if (r.prices_include_vat !== null && typeof r.prices_include_vat !== "boolean") {
        return { error: "prices_include_vat must be true, false, or null when the garage isn't VAT registered." };
      }
      const items: ServiceDraft[] = [];
      const seen = new Set<string>();
      for (let i = 0; i < r.services.length; i++) {
        const parsed = parseServiceItem(r.services[i], i);
        if ("error" in parsed) return parsed;
        const key = parsed.item.name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        items.push(parsed.item);
      }
      return { payload: { kind, pricesIncludeVat: r.prices_include_vat, items } };
    }
  }
}

// ---------------------------------------------------------------------------
// Card text the owner sees (and the model is told what was saved).
// ---------------------------------------------------------------------------

const AI_PROFILE_LABELS: Record<keyof AiProfileAnswers, string> = {
  specialisms: "Specialisms",
  marques: "Marques",
  tone: "Tone of voice",
  services: "Services",
  signatureServices: "Services to promote",
  amenities: "Amenities",
  leadTime: "Booking lead time",
  diagnostics: "Diagnostics",
  doesNotDo: "Doesn't do",
  partsPolicy: "Parts policy",
  tyres: "Tyres",
  bookingPreference: "How customers book",
  promotions: "Promotions",
  receptionistStyle: "Receptionist style",
  escalation: "Hand off to a person when",
  neverSay: "Never say",
  extraNotes: "Other notes",
};

export function describeVatCheck(c: VatCheckSummary): string {
  if (c.status === "registered") return `Registered to ${c.name}${c.postcode ? `, ${c.postcode}` : ""}`;
  if (c.status === "not_found") return "HMRC has no record of this number. Check it before you apply.";
  return "Couldn't check with HMRC just now";
}

export function describeProposal(payload: ProposalPayload): ProposalCard {
  switch (payload.kind) {
    case "business_details": {
      const v = payload.value;
      return {
        title: "Business and VAT details",
        lines: [
          { label: "Business type", value: v.businessStructure ? BUSINESS_STRUCTURE_LABELS[v.businessStructure] : "Not set" },
          { label: "VAT registered", value: v.vatRegistered ? "Yes" : "No" },
          ...(payload.company
            ? [
                { label: "Registered name", value: payload.company.legalName },
                { label: "Company number", value: payload.company.companyNumber },
                { label: "Registered office", value: payload.company.registeredOffice || "Not listed" },
              ]
            : []),
          ...(v.vatRegistered ? [{ label: "VAT number", value: v.vatNumber ?? "Not given yet" }] : []),
          ...(v.vatRegistered && v.vatNumber && payload.vatCheck ? [{ label: "HMRC check", value: describeVatCheck(payload.vatCheck) }] : []),
        ],
      };
    }
    case "opening_hours":
      return {
        title: "Opening hours",
        lines: WEEKDAY_ORDER.map((wd) => {
          const h = payload.weekly[wd];
          return { label: WEEKDAY_FULL[wd], value: h ? formatDayHours(h) : "Closed" };
        }),
      };
    case "bays":
      return {
        title: payload.names.length === 1 ? "Add 1 workshop bay" : `Add ${payload.names.length} workshop bays`,
        lines: [{ label: "Bays", value: payload.names.join(", ") }],
      };
    case "mot_arrangement":
      return {
        title: "MOT arrangement",
        lines: [{ label: "MOTs", value: payload.motSubcontracted ? "Subcontracted to another garage" : "Tested here" }],
      };
    case "ai_profile":
      return {
        title: "How the AI talks about your garage",
        lines: (Object.keys(payload.answers) as (keyof AiProfileAnswers)[]).map((k) => {
          const v = payload.answers[k];
          return { label: AI_PROFILE_LABELS[k], value: Array.isArray(v) ? v.join(", ") || "None" : v || "None" };
        }),
      };
    case "policies":
      return { title: "Pricing and quote policies", lines: describePolicies(payload.values) };
    case "services":
      return {
        title: payload.items.length === 1 ? "Add 1 service to your price list" : `Add ${payload.items.length} services to your price list`,
        lines: [
          ...payload.items.map((it) => ({ label: it.name, value: `${formatServicePrice(it.price)} · ${formatDuration(it.durationMinutes)}` })),
          ...(payload.pricesIncludeVat === null
            ? []
            : [{ label: "VAT on prices", value: payload.pricesIncludeVat ? "Prices include VAT" : "VAT added on top" }]),
        ],
      };
  }
}

const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

/**
 * The organization columns a policies proposal writes. Parts markup becomes a
 * single catch-all band (what Settings shows as one row); bands by part price
 * stay a Settings job.
 */
export function policyColumnsFor(v: PricingPolicies): {
  labour_charge_rate?: number;
  parts_markup_rules?: { upToCost: null; multiplier: number }[];
  quote_deposit_pct?: number;
  no_show_fee_pence?: number;
  quote_validity_days?: number;
} {
  return {
    ...(v.labourRate !== undefined ? { labour_charge_rate: v.labourRate } : {}),
    ...(v.partsMarkupPct !== undefined
      ? { parts_markup_rules: [{ upToCost: null, multiplier: Math.round((1 + v.partsMarkupPct / 100) * 100) / 100 }] }
      : {}),
    ...(v.depositPct !== undefined ? { quote_deposit_pct: v.depositPct } : {}),
    ...(v.noShowFeePence !== undefined ? { no_show_fee_pence: v.noShowFeePence } : {}),
    ...(v.quoteValidityDays !== undefined ? { quote_validity_days: v.quoteValidityDays } : {}),
  };
}

/** Card lines for pricing policies, in the order the copilot asks them. */
export function describePolicies(v: PricingPolicies): { label: string; value: string }[] {
  const lines: { label: string; value: string }[] = [];
  if (v.labourRate !== undefined) lines.push({ label: "Labour rate", value: `${gbp.format(v.labourRate)} an hour, before VAT` });
  if (v.partsMarkupPct !== undefined) {
    const mult = Math.round((1 + v.partsMarkupPct / 100) * 100) / 100;
    lines.push({ label: "Parts markup", value: v.partsMarkupPct === 0 ? "Sold at cost" : `Cost + ${v.partsMarkupPct}% (cost × ${mult})` });
  }
  if (v.depositPct !== undefined) {
    lines.push({ label: "Deposit on quotes", value: v.depositPct === 0 ? "None" : `${v.depositPct}% when a customer accepts online` });
  }
  if (v.noShowFeePence !== undefined) {
    lines.push({ label: "No-show fee", value: v.noShowFeePence === 0 ? "None" : `${gbp.format(v.noShowFeePence / 100)}, card saved when booking online` });
  }
  if (v.quoteValidityDays !== undefined) {
    lines.push({ label: "Quotes valid for", value: v.quoteValidityDays === 1 ? "1 day" : `${v.quoteValidityDays} days` });
  }
  return lines;
}

export function formatServicePrice(price: number | null): string {
  return price === null ? "Price to add" : gbp.format(price);
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** One line per card, for telling the model what the owner now has. */
export function cardAsText(card: ProposalCard): string {
  return `${card.title}: ${card.lines.map((l) => `${l.label} ${l.value}`).join("; ")}`;
}
