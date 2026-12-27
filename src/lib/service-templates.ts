// Starter price-list entries the setup copilot offers a new garage.
//
// The copilot picks entries from here by id rather than inventing services, so
// the name, category, typical duration and VAT treatment come from code (the
// same way its questions come from setup-copilot-questions.ts). Prices are
// never here: only the owner says what they charge. Durations are typical
// diary slots the owner can change later on the Services page.
//
// Pure module: the chat, the card and the server all read it.

import type { VatTreatment } from "@/lib/vat";

export type ServiceTemplate = {
  id: string;
  name: string;
  /** Lower-case, matching the Services page categories. */
  category: string;
  durationMinutes: number;
  vatTreatment: VatTreatment;
  /** Shown on the card beside the price box. */
  hint?: string;
  /** For someone buying a car they don't own yet (services.pre_purchase). */
  prePurchase?: boolean;
};

export const SERVICE_TEMPLATES = [
  {
    id: "mot",
    name: "MOT test (class 4)",
    category: "mot",
    durationMinutes: 60,
    // The MOT test fee is outside the scope of VAT.
    vatTreatment: "outside_scope",
    hint: "No VAT. There's a legal maximum fee (see gov.uk/mot-test-fees).",
  },
  { id: "interim_service", name: "Interim service", category: "servicing", durationMinutes: 90, vatTreatment: "standard" },
  { id: "full_service", name: "Full service", category: "servicing", durationMinutes: 180, vatTreatment: "standard" },
  { id: "major_service", name: "Major service", category: "servicing", durationMinutes: 240, vatTreatment: "standard" },
  { id: "diagnostic_check", name: "Diagnostic check", category: "diagnostics", durationMinutes: 60, vatTreatment: "standard" },
  {
    id: "pre_purchase_inspection",
    name: "Pre-purchase inspection",
    category: "diagnostics",
    durationMinutes: 120,
    vatTreatment: "standard",
    hint: "For someone buying a used car. They get a report before they pay for it.",
    prePurchase: true,
  },
  { id: "aircon_regas", name: "Air-con regas", category: "air conditioning", durationMinutes: 60, vatTreatment: "standard" },
  { id: "front_brake_pads", name: "Front brake pads", category: "brakes", durationMinutes: 60, vatTreatment: "standard" },
  { id: "front_pads_discs", name: "Front brake pads and discs", category: "brakes", durationMinutes: 90, vatTreatment: "standard" },
  { id: "cambelt", name: "Cambelt replacement", category: "general", durationMinutes: 240, vatTreatment: "standard" },
  { id: "clutch", name: "Clutch replacement", category: "clutch & gearbox", durationMinutes: 360, vatTreatment: "standard" },
  { id: "battery", name: "Battery supply and fit", category: "electrics", durationMinutes: 30, vatTreatment: "standard" },
  { id: "tyre_fitting", name: "Tyre fitting (per tyre)", category: "tyres", durationMinutes: 30, vatTreatment: "standard" },
  { id: "wheel_alignment", name: "Wheel alignment", category: "tyres", durationMinutes: 45, vatTreatment: "standard" },
  { id: "exhaust_check", name: "Exhaust check", category: "exhausts", durationMinutes: 30, vatTreatment: "standard" },
  {
    id: "general_repair",
    name: "General repair",
    category: "general",
    durationMinutes: 60,
    vatTreatment: "standard",
    hint: "Leave the price blank if you quote each repair.",
  },
] as const satisfies readonly ServiceTemplate[];

export type ServiceTemplateId = (typeof SERVICE_TEMPLATES)[number]["id"];
export const SERVICE_TEMPLATE_IDS = SERVICE_TEMPLATES.map((t) => t.id) as ServiceTemplateId[];

export function getServiceTemplate(id: string): ServiceTemplate | null {
  return (SERVICE_TEMPLATES as readonly ServiceTemplate[]).find((t) => t.id === id) ?? null;
}

/** Which starter entries fit each answer to the "Which jobs do you take on?" question. */
/** Keys are SERVICE_OPTIONS labels (ai-profile-shared); a test keeps them in step. */
export const TEMPLATES_FOR_SERVICE_OPTION: Record<string, ServiceTemplateId[]> = {
  MOT: ["mot"],
  "Full / interim service": ["interim_service", "full_service", "major_service"],
  Brakes: ["front_brake_pads", "front_pads_discs"],
  "Clutch & transmission": ["clutch"],
  "Engine / timing": ["cambelt"],
  Diagnostics: ["diagnostic_check"],
  "Air-con regas": ["aircon_regas"],
  Tyres: ["tyre_fitting"],
  "Wheel alignment": ["wheel_alignment"],
  Exhaust: ["exhaust_check"],
  // Quoted per job, and alignment has its own answer.
  "Suspension & steering": [],
  "Battery & electrics": ["battery"],
  "Cambelt / timing belt": ["cambelt"],
  "General repairs": ["general_repair"],
};

/** The model's guide: template id → name, one line each, with the job answers that suggest it. */
export function serviceTemplatesAsText(): string {
  const byTemplate = new Map<string, string[]>();
  for (const [option, ids] of Object.entries(TEMPLATES_FOR_SERVICE_OPTION)) {
    for (const id of ids) byTemplate.set(id, [...(byTemplate.get(id) ?? []), option]);
  }
  return SERVICE_TEMPLATES.map(
    (t) => `${t.id}: ${t.name} (${t.durationMinutes} min)${byTemplate.has(t.id) ? ` — for "${byTemplate.get(t.id)!.join('", "')}"` : ""}`,
  ).join("\n");
}
