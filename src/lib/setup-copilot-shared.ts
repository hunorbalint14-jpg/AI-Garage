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
  parseWeeklyHours,
  type DayHours,
  type WeeklyHours,
} from "@/lib/business-hours";
import {
  normaliseWeeklyHours,
  normaliseVatRegistration,
  normaliseDepositPct,
  normaliseDepositMinTotal,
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

export type ProposalKind =
  | "business_details"
  | "opening_hours"
  | "bays"
  | "mot_arrangement"
  | "ai_profile"
  | "services"
  | "policies"
  | "branches"
  | "branch_address"
  | "team_invites"
  | "handoff";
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
  // A new branch is a new site customers can book (and may count towards the plan).
  branches: "confirm",
  // Printed on customer emails, texts and invoices.
  branch_address: "confirm",
  // Invites email real people: each one sends only on the owner's own click.
  team_invites: "confirm",
  // Stripe, accounting, logo and import are done by the owner on a button.
  handoff: "confirm",
};

/**
 * Kinds whose saved change can be put back from the chat. Branches, sent
 * invites and finished hand-offs can't: they're removed in Settings.
 */
export const UNDOABLE_KINDS: ReadonlySet<ProposalKind> = new Set([
  "business_details", "opening_hours", "bays", "mot_arrangement", "ai_profile", "services", "policies", "branch_address",
]);

/**
 * Kinds that change the whole business rather than one branch (for the audit
 * log, and for saying on a card who a change affects).
 */
export const ORG_KINDS: ReadonlySet<ProposalKind> = new Set(["business_details", "ai_profile", "policies", "branches"]);

/** A live garage confirms everything: hours and bays then shape real bookings. */
export function tierFor(kind: ProposalKind, live: boolean): ProposalTier {
  return live ? "confirm" : BASE_TIER[kind];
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
  | {
      kind: "opening_hours";
      weekly: WeeklyHours;
      /**
       * Set when only some days change (support assistant). Apply merges these
       * into the hours saved at that moment, so a card left open for a while
       * can't put the other days back to what they were.
       */
      changes?: HoursChange[];
    }
  | { kind: "bays"; names: string[] }
  | { kind: "mot_arrangement"; motSubcontracted: boolean }
  | { kind: "ai_profile"; answers: Partial<AiProfileAnswers> }
  | {
      kind: "services";
      /** Whether the prices include VAT. Null when the garage isn't VAT registered (stored as included). */
      pricesIncludeVat: boolean | null;
      items: ServiceDraft[];
    }
  | { kind: "policies"; values: PricingPolicies }
  | { kind: "branches"; branches: BranchDraft[] }
  | { kind: "branch_address"; address: string }
  | { kind: "team_invites"; invites: InviteDraft[] }
  | HandoffPayload;

/** One day's new hours. hours null = closed that day. */
export type HoursChange = { weekday: number; hours: DayHours | null };

/** An extra site the owner named. Created prelive, like any new branch. */
export type BranchDraft = { name: string; address: string | null };

export const TEAM_ROLES = {
  manager: "Manager",
  service_advisor: "Service advisor",
  mechanic: "Technician",
  apprentice: "Apprentice",
  receptionist: "Receptionist",
  parts: "Parts",
  bookkeeper: "Bookkeeper",
  admin: "Admin (all branches)",
  accountant: "Accountant (all branches)",
} as const;
export type TeamRole = keyof typeof TEAM_ROLES;
export const TEAM_ROLE_IDS = Object.keys(TEAM_ROLES) as TeamRole[];
export function isTeamRole(v: unknown): v is TeamRole {
  return typeof v === "string" && Object.hasOwn(TEAM_ROLES, v);
}

/** One drafted invite. Nothing is emailed until the owner presses its Send. */
export type InviteDraft = {
  name: string | null;
  email: string;
  role: TeamRole;
  status: "draft" | "sent" | "skipped";
  /** Last send failure, shown on the row. */
  error?: string;
};

export type HandoffTarget = "stripe" | "accounting" | "logo" | "import";
export type AccountingProvider = "xero" | "quickbooks" | "sage";
export const ACCOUNTING_PROVIDERS: Record<AccountingProvider, string> = { xero: "Xero", quickbooks: "QuickBooks", sage: "Sage" };

/**
 * A button that sends the owner to a flow only they can do (Stripe's identity
 * checks, the accounting provider's sign-in, picking a logo file, an import).
 * startedAt marks a click that left the chat; on their return the page checks
 * what actually changed and tells the copilot.
 */
export type HandoffPayload = {
  kind: "handoff";
  target: HandoffTarget;
  provider?: AccountingProvider;
  startedAt?: string;
  /** Non-demo customers when the import was opened, to tell how many came in. */
  customersBefore?: number;
};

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
  /** Smallest quote (£ inc VAT) the deposit applies to. Absent = every quote. Only with depositPct above 0. */
  depositMinTotal?: number;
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
  prePurchase?: boolean;
  /** Copied from another branch: that service's own setting, when it differs from the card's. */
  vatIncluded?: boolean;
  description?: string | null;
};

export type VatCheckSummary =
  | { status: "registered"; name: string; postcode: string | null }
  | { status: "not_found" }
  | { status: "unavailable" };

/** `was` = the value being replaced, shown when changing a garage that's already set up. */
export type ProposalCardLine = { label: string; value: string; was?: string };
export type ProposalCard = { title: string; lines: ProposalCardLine[] };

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
  change_opening_hours: "opening_hours",
  add_bays: "bays",
  set_mot_arrangement: "mot_arrangement",
  update_ai_profile: "ai_profile",
  propose_services: "services",
  propose_policies: "policies",
  propose_branches: "branches",
  set_branch_address: "branch_address",
  draft_team_invites: "team_invites",
  offer_handoff: "handoff",
};

const MAX_BRANCHES_PER_CARD = 10;
const MAX_INVITES_PER_CARD = 15;
// Same shape check as the sign-up and invite forms (a dot in the domain).
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normaliseInviteEmail(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}

/**
 * The copilot may only draft invites to addresses the owner typed in this
 * chat, so a misheard or invented address never reaches the card.
 */
export function emailsNotFromOwner(invites: Pick<InviteDraft, "email">[], ownerText: string): string[] {
  const said = ownerText.toLowerCase();
  return invites.map((i) => i.email).filter((e) => !said.includes(e));
}

/**
 * The owner's edits to one invite row before Send: name, email and role as
 * shown in the row's boxes.
 */
export function applyInviteEdits(draft: InviteDraft, edits: unknown): { error: string } | { draft: InviteDraft } {
  const r = (edits && typeof edits === "object" ? edits : {}) as Record<string, unknown>;
  const email = r.email === undefined ? draft.email : normaliseInviteEmail(r.email);
  if (!email) return { error: "That email address doesn't look right." };
  const role = r.role === undefined ? draft.role : r.role;
  if (!isTeamRole(role)) return { error: "Pick a role." };
  const name = r.name === undefined ? draft.name : (typeof r.name === "string" ? r.name.trim().slice(0, 80) : "") || null;
  return { draft: { ...draft, email, role, name } };
}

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
  return { item: { name, category, price: price.price, durationMinutes, vatTreatment, ...(template?.hint ? { hint: template.hint } : {}), ...(template?.prePurchase ? { prePurchase: true } : {}) } };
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

/** Tool input for changing some days and leaving the rest. `weekly` is filled in from the saved hours. */
function parseHoursChanges(r: Record<string, unknown>): { error: string } | { payload: ProposalPayload } {
  if (!Array.isArray(r.days) || r.days.length === 0) return { error: "Give at least one day to change." };
  const changes: HoursChange[] = [];
  for (const d of r.days) {
    const row = (d && typeof d === "object" ? d : {}) as Record<string, unknown>;
    const weekday = DAY_NAMES[str(row.day, 12).toLowerCase()];
    if (weekday === undefined) return { error: `Unknown day "${String(row.day)}". Use monday … sunday.` };
    if (changes.some((c) => c.weekday === weekday)) return { error: `${WEEKDAY_FULL[weekday]} is listed twice.` };
    if (row.closed === true) {
      changes.push({ weekday, hours: null });
      continue;
    }
    const open = parseClock(row.open);
    const close = parseClock(row.close);
    if (open === null || close === null || open >= close) {
      return { error: `${WEEKDAY_FULL[weekday]} needs an opening time before its closing time, as HH:MM, or closed true.` };
    }
    changes.push({ weekday, hours: { open, close } });
  }
  return { payload: { kind: "opening_hours", weekly: {}, changes } };
}

/**
 * Saved hours with some days changed. A branch with no hours saved runs on the
 * defaults, so those are what the untouched days keep.
 */
export function mergeHours(saved: unknown, changes: HoursChange[]): { error: string } | { weekly: WeeklyHours } {
  const weekly = { ...parseWeeklyHours(saved) };
  for (const c of changes) {
    if (c.hours) weekly[c.weekday] = c.hours;
    else delete weekly[c.weekday];
  }
  if (Object.keys(weekly).length === 0) return { error: "That would leave no open days. Keep at least one, or add special closed days in Settings > Booking." };
  return { weekly };
}

/** Renumber bays the owner didn't name, so "Bay 1" isn't added to a branch that already has one. */
export function nameNewBays(names: string[], given: unknown, existing: string[]): string[] {
  // As parseProposalInput reads them: blanks dropped, typed names first.
  const typed = Array.isArray(given) ? given.filter((n) => str(n, 40)).length : 0;
  const isTyped = names.map((_, i) => i < typed);
  const taken = new Set([...existing, ...names.filter((_, i) => isTyped[i])].map((n) => n.trim().toLowerCase()));
  let n = 0;
  return names.map((name, i) => {
    if (isTyped[i]) return name;
    do n++;
    while (taken.has(`bay ${n}`));
    return `Bay ${n}`;
  });
}

/** Put the current value beside each line it replaces. Lines match by label; unchanged ones stay plain. */
export function withCurrentValues(card: ProposalCard, current: { label: string; value: string }[]): ProposalCard {
  const now = new Map(current.map((l) => [l.label, l.value]));
  return {
    ...card,
    lines: card.lines.map((l) => {
      const was = now.get(l.label);
      return was !== undefined && was !== l.value ? { ...l, was } : l;
    }),
  };
}

/**
 * The branch a session's cards belong to may not be the one the owner is
 * looking at now (they can switch in another tab, or leave a card open).
 * Returns the context pointed at the session's branch, or null when the owner
 * can no longer act there.
 */
export function contextForBranch<L extends { id: string }, C extends { location: L; activeLocation: L; accessibleLocations: L[] }>(
  ctx: C,
  locationId: string,
): C | null {
  if (ctx.location.id === locationId) return ctx;
  const location = ctx.accessibleLocations.find((l) => l.id === locationId);
  return location ? { ...ctx, location, activeLocation: location } : null;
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
      if (toolName === "change_opening_hours") return parseHoursChanges(r);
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
      const min = normaliseDepositMinTotal(r.deposit_min_quote);
      if ("error" in min) return { error: `deposit_min_quote: ${min.error}` };
      if (min.value !== null) {
        if (values.depositPct === undefined) return { error: "deposit_min_quote needs deposit_pct with it." };
        if (values.depositPct > 0) values.depositMinTotal = min.value;
      }
      if (Object.keys(values).length === 0) return { error: "Send at least one policy the owner answered." };
      return { payload: { kind, values } };
    }
    case "branches": {
      if (!Array.isArray(r.branches) || r.branches.length === 0) return { error: "Give at least one branch." };
      if (r.branches.length > MAX_BRANCHES_PER_CARD) return { error: `Up to ${MAX_BRANCHES_PER_CARD} branches per card.` };
      const branches: BranchDraft[] = [];
      const seen = new Set<string>();
      for (const raw of r.branches) {
        const row = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
        const name = str(row.name, 80);
        if (!name) return { error: "Each branch needs a name." };
        if (seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        branches.push({ name, address: str(row.address, 500) || null });
      }
      return { payload: { kind, branches } };
    }
    case "branch_address": {
      const address = str(r.address, 500);
      if (address.length < 5) return { error: "Give the branch's full postal address, as the owner typed it." };
      return { payload: { kind, address } };
    }
    case "team_invites": {
      if (!Array.isArray(r.invites) || r.invites.length === 0) return { error: "Give at least one person to invite." };
      if (r.invites.length > MAX_INVITES_PER_CARD) return { error: `Up to ${MAX_INVITES_PER_CARD} invites per card.` };
      const invites: InviteDraft[] = [];
      const seen = new Set<string>();
      for (const raw of r.invites) {
        const row = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
        const email = normaliseInviteEmail(row.email);
        if (!email) return { error: `"${String(row.email ?? "")}" isn't an email address. Ask the owner for it.` };
        if (!isTeamRole(row.role)) return { error: `${email}: role must be one of ${TEAM_ROLE_IDS.join(", ")}.` };
        if (seen.has(email)) continue;
        seen.add(email);
        invites.push({ name: str(row.name, 80) || null, email, role: row.role, status: "draft" });
      }
      return { payload: { kind, invites } };
    }
    case "handoff": {
      const target = r.target;
      if (target !== "stripe" && target !== "accounting" && target !== "logo" && target !== "import") {
        return { error: "target must be stripe, accounting, logo or import." };
      }
      if (target === "accounting") {
        const provider = r.provider;
        if (provider !== "xero" && provider !== "quickbooks" && provider !== "sage") {
          return { error: "For accounting, provider must be xero, quickbooks or sage." };
        }
        return { payload: { kind, target, provider } };
      }
      return { payload: { kind, target } };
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
        title: payload.changes ? "Change opening hours" : "Opening hours",
        lines: WEEKDAY_ORDER.filter((wd) => !payload.changes || payload.changes.some((c) => c.weekday === wd)).map((wd) => {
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
    case "branches":
      return {
        title: payload.branches.length === 1 ? "Add 1 branch" : `Add ${payload.branches.length} branches`,
        lines: payload.branches.map((b) => ({ label: b.name, value: b.address ?? "Address to add" })),
      };
    case "branch_address":
      return { title: "Branch address", lines: [{ label: "Address", value: payload.address }] };
    case "team_invites":
      return {
        title: payload.invites.length === 1 ? "Invite 1 person" : `Invite ${payload.invites.length} people`,
        lines: payload.invites.map((i) => ({
          label: i.name ?? i.email,
          value: `${i.name ? `${i.email} · ` : ""}${TEAM_ROLES[i.role]} · ${i.status === "sent" ? "invite sent" : i.status === "skipped" ? "skipped" : "draft, not sent"}`,
        })),
      };
    case "handoff":
      return describeHandoff(payload);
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

export function describeHandoff(p: HandoffPayload): ProposalCard {
  switch (p.target) {
    case "stripe":
      return {
        title: "Take card payments with Stripe",
        lines: [{ label: "What happens", value: "Stripe asks for your business and bank details and checks your ID. You come back here when it's done." }],
      };
    case "accounting": {
      const name = ACCOUNTING_PROVIDERS[p.provider ?? "xero"];
      return {
        title: `Connect ${name}`,
        lines: [{ label: "What happens", value: `You sign in to ${name} and allow AI Garage to send invoices and payments to it. You come back here after.` }],
      };
    }
    case "logo":
      return {
        title: "Add your logo",
        lines: [{ label: "Where it shows", value: "Your booking page, emails, quotes and invoices. PNG, JPG, WEBP or SVG, up to 2 MB." }],
      };
    case "import":
      return {
        title: "Import your customers",
        lines: [{ label: "What happens", value: "Upload a spreadsheet from your old system. You see a preview, and nothing is saved until you confirm." }],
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
  quote_deposit_min_total?: number | null;
  no_show_fee_pence?: number;
  quote_validity_days?: number;
} {
  return {
    ...(v.labourRate !== undefined ? { labour_charge_rate: v.labourRate } : {}),
    ...(v.partsMarkupPct !== undefined
      ? { parts_markup_rules: [{ upToCost: null, multiplier: Math.round((1 + v.partsMarkupPct / 100) * 100) / 100 }] }
      : {}),
    // The card says which quotes the deposit covers, so applying it sets (or clears) the minimum too.
    ...(v.depositPct !== undefined ? { quote_deposit_pct: v.depositPct, quote_deposit_min_total: v.depositMinTotal ?? null } : {}),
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
    const which = v.depositMinTotal === undefined ? "" : ` a quote of ${gbp.format(v.depositMinTotal)} or more (inc VAT)`;
    lines.push({ label: "Deposit on quotes", value: v.depositPct === 0 ? "None" : `${v.depositPct}% when a customer accepts${which} online` });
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
  return `${card.title}: ${card.lines.map((l) => `${l.label} ${l.value}${l.was !== undefined ? ` (was ${l.was})` : ""}`).join("; ")}`;
}

// ---------------------------------------------------------------------------
// Hand-offs: what the owner did after leaving the chat.
// ---------------------------------------------------------------------------

/** Read from the database when the owner comes back, never from the URL. */
export type HandoffState = {
  /** connected = charges enabled; submitted = details sent, Stripe still checking; started = account made, form not finished. */
  stripe: "connected" | "submitted" | "started" | "none";
  accounting: AccountingProvider | null;
  logo: boolean;
  /** Non-demo customers in the org. */
  customers: number;
};

/** A cookie-carried code from the provider's redirect, worth telling the owner about. */
const ACCOUNTING_RESULT_NOTES: Record<string, string> = {
  "no-tenants": "the account they signed in to has no organisation to connect",
  forbidden: "only the owner or an admin can connect accounting",
  "bad-state": "the sign-in took too long or was finished in a different browser",
  "exchange-failed": "the provider didn't complete the connection",
  error: "they cancelled or the provider refused",
};

/** Does a card take the same place as another (so a newer one replaces it while it's still pending)? */
export function sameCardSlot(a: Proposal, b: Proposal): boolean {
  if (a.kind !== b.kind) return false;
  // Invites to different people are separate cards; an older card may still have unsent drafts.
  if (a.kind === "team_invites") return false;
  if (a.payload.kind === "handoff" && b.payload.kind === "handoff") return a.payload.target === b.payload.target;
  return true;
}

/**
 * Settle the hand-offs the owner left the chat for. Each one they finished is
 * marked done; one they came back from without finishing stays on its card to
 * try again. Returns the notes the copilot reads on its next turn (empty when
 * nothing was waiting).
 */
export function settleHandoffs(
  proposals: Proposal[],
  state: HandoffState,
  result: string | null = null,
): { proposals: Proposal[]; notes: string[] } {
  const notes: string[] = [];
  const next = proposals.map((p): Proposal => {
    if (p.payload.kind !== "handoff" || p.status !== "pending" || !p.payload.startedAt) return p;
    const h = p.payload;
    const reopened: Proposal = { ...p, payload: { kind: "handoff", target: h.target, ...(h.provider ? { provider: h.provider } : {}) } };
    const done: Proposal = { ...reopened, status: "applied" };
    switch (h.target) {
      case "stripe":
        if (state.stripe === "connected") {
          notes.push("came back from Stripe: card payments are switched on.");
          return done;
        }
        if (state.stripe === "submitted") {
          notes.push("came back from Stripe with their details sent. Stripe is still checking them; card payments switch on when it's finished, usually within a day.");
          return done;
        }
        notes.push("came back from Stripe without finishing. They can carry on from the same card, or later from Settings > Payments.");
        return reopened;
      case "accounting": {
        const name = ACCOUNTING_PROVIDERS[h.provider ?? "xero"];
        if (state.accounting) {
          const got = ACCOUNTING_PROVIDERS[state.accounting];
          notes.push(got === name ? `connected ${name}.` : `connected ${got} (the card was for ${name}).`);
          return done;
        }
        const why = result ? ACCOUNTING_RESULT_NOTES[result] : undefined;
        notes.push(`came back from ${name} without connecting it${why ? `: ${why}` : ""}. They can try again from the card, or later from Settings > Integrations.`);
        return reopened;
      }
      case "import": {
        const added = state.customers - (h.customersBefore ?? 0);
        if (added > 0) {
          notes.push(`imported customers: ${added} added. The branch is prelive, so none of them is messaged until they go live.`);
          return done;
        }
        notes.push("came back from the import without adding any customers. They can open it again from the card.");
        return reopened;
      }
      case "logo":
        // Uploaded in the chat itself; nothing to settle.
        return p;
    }
  });
  return { proposals: next, notes };
}
