import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { WeeklyHours } from "@/lib/business-hours";
import type { VatTreatment } from "@/lib/vat";
import { hoursMirror, type BusinessStructure, type CompanyDetails, type VatRegistration } from "@/lib/settings-validation";

// Typed write cores for settings that both the Settings forms and the setup
// copilot change. Callers do their own authorisation (requireStaffContext +
// role check) and their own audit/revalidation; these only write and read back,
// so both surfaces share one write path. Inputs must already be
// normalised through lib/settings-validation.

type Admin = ReturnType<typeof createAdminClient>;
export type WriteResult = { error: string } | { ok: true };

export async function readVatRegistration(admin: Admin, organizationId: string): Promise<VatRegistration> {
  const { data } = await admin
    .from("organizations")
    .select("vat_registered, vat_number, business_structure")
    .eq("id", organizationId)
    .maybeSingle();
  const row = data as { vat_registered: boolean | null; vat_number: string | null; business_structure: string | null } | null;
  return {
    vatRegistered: row?.vat_registered ?? true,
    vatNumber: row?.vat_number ?? null,
    businessStructure: (row?.business_structure as BusinessStructure | null) ?? null,
  };
}

export async function writeVatRegistration(admin: Admin, organizationId: string, v: VatRegistration): Promise<WriteResult> {
  const { error } = await admin
    .from("organizations")
    .update({ vat_registered: v.vatRegistered, vat_number: v.vatNumber, business_structure: v.businessStructure })
    .eq("id", organizationId);
  return error ? { error: error.message } : { ok: true };
}

export async function readCompanyDetails(admin: Admin, organizationId: string): Promise<CompanyDetails | null> {
  const { data } = await admin
    .from("organizations")
    .select("company_number, legal_name, registered_office")
    .eq("id", organizationId)
    .maybeSingle();
  const row = data as { company_number: string | null; legal_name: string | null; registered_office: string | null } | null;
  if (!row?.company_number) return null;
  return { companyNumber: row.company_number, legalName: row.legal_name ?? "", registeredOffice: row.registered_office ?? "" };
}

/** null clears them (e.g. undoing a lookup on a garage that had none). */
export async function writeCompanyDetails(admin: Admin, organizationId: string, c: CompanyDetails | null): Promise<WriteResult> {
  const { error } = await admin
    .from("organizations")
    .update({
      company_number: c?.companyNumber ?? null,
      legal_name: c ? c.legalName.slice(0, 200) || null : null,
      registered_office: c ? c.registeredOffice.slice(0, 300) || null : null,
    })
    .eq("id", organizationId);
  return error ? { error: error.message } : { ok: true };
}

export async function readMotSubcontracted(admin: Admin, locationId: string): Promise<boolean> {
  const { data } = await admin.from("locations").select("mot_subcontracted").eq("id", locationId).maybeSingle();
  return !!(data as { mot_subcontracted: boolean | null } | null)?.mot_subcontracted;
}

export async function writeMotSubcontracted(
  admin: Admin,
  organizationId: string,
  locationId: string,
  motSubcontracted: boolean,
): Promise<WriteResult> {
  const { error } = await admin
    .from("locations")
    .update({ mot_subcontracted: motSubcontracted })
    .eq("id", locationId)
    .eq("organization_id", organizationId);
  return error ? { error: error.message } : { ok: true };
}

/** The branch's postal address, printed on customer messages and invoices. */
export async function readBranchAddress(admin: Admin, locationId: string): Promise<string | null> {
  const { data } = await admin.from("locations").select("address").eq("id", locationId).maybeSingle();
  return (data as { address: string | null } | null)?.address?.trim() || null;
}

export async function writeBranchAddress(admin: Admin, organizationId: string, locationId: string, address: string | null): Promise<WriteResult> {
  const { error } = await admin.from("locations").update({ address }).eq("id", locationId).eq("organization_id", organizationId);
  return error ? { error: error.message } : { ok: true };
}

// business_hours is NOT NULL, default {} (= not set up yet).
export async function readBusinessHours(admin: Admin, locationId: string): Promise<WeeklyHours> {
  const { data } = await admin.from("locations").select("business_hours").eq("id", locationId).maybeSingle();
  return ((data as { business_hours: WeeklyHours | null } | null)?.business_hours ?? {}) as WeeklyHours;
}

// An empty object puts the branch back to "hours not set" (the copilot's undo
// when it had none before); the scalar mirror is left as it was.
export async function writeBusinessHours(admin: Admin, locationId: string, weekly: WeeklyHours): Promise<WriteResult> {
  const mirror = Object.keys(weekly).length > 0 ? hoursMirror(weekly) : null;
  const { error } = await admin
    .from("locations")
    .update({
      business_hours: weekly,
      ...(mirror ? { business_hours_start: mirror.start, business_hours_end: mirror.end } : {}),
    })
    .eq("id", locationId);
  return error ? { error: error.message } : { ok: true };
}

export async function countBays(admin: Admin, locationId: string): Promise<number> {
  const { count } = await admin.from("bays").select("id", { count: "exact", head: true }).eq("location_id", locationId);
  return count ?? 0;
}

export async function listBayNames(admin: Admin, locationId: string): Promise<string[]> {
  const { data } = await admin.from("bays").select("name").eq("location_id", locationId);
  return ((data ?? []) as { name: string }[]).map((r) => r.name);
}

// Appends bays after the branch's existing ones; returns the new ids so an
// undo can remove exactly what was added.
export async function insertBays(
  admin: Admin,
  locationId: string,
  bays: { name: string; description?: string | null }[],
): Promise<{ error: string } | { ids: string[] }> {
  if (bays.length === 0) return { ids: [] };
  const start = await countBays(admin, locationId);
  const { data, error } = await admin
    .from("bays")
    .insert(
      bays.map((b, i) => ({
        location_id: locationId,
        name: b.name,
        description: b.description ?? null,
        sort_order: start + i,
      })),
    )
    .select("id");
  if (error) return { error: error.message };
  return { ids: ((data ?? []) as { id: string }[]).map((r) => r.id) };
}

export async function deleteBays(admin: Admin, locationId: string, ids: string[]): Promise<WriteResult> {
  if (ids.length === 0) return { ok: true };
  const { error } = await admin.from("bays").delete().eq("location_id", locationId).in("id", ids);
  return error ? { error: error.message } : { ok: true };
}

// ---------------------------------------------------------------------------
// Services (the branch's price list). Same columns the Services page writes.
// ---------------------------------------------------------------------------

export type ServiceInsert = {
  name: string;
  category: string;
  price: number | null;
  durationMinutes: number;
  vatIncluded: boolean;
  vatTreatment: VatTreatment;
  description?: string | null;
  prePurchase?: boolean;
};

/** Names of the branch's active services, for skipping ones it already has. */
export async function listServiceNames(admin: Admin, locationId: string): Promise<string[]> {
  const { data } = await admin.from("services").select("name").eq("location_id", locationId).eq("active", true).order("name");
  return ((data ?? []) as { name: string }[]).map((r) => r.name);
}

/** The branch's active price list, for copying it to another branch. */
export async function listServices(admin: Admin, locationId: string): Promise<ServiceInsert[]> {
  const { data } = await admin
    .from("services")
    .select("name, category, description, price, duration_minutes, vat_included, vat_treatment, pre_purchase")
    .eq("location_id", locationId)
    .eq("active", true)
    .order("category")
    .order("name");
  type Row = {
    name: string;
    category: string | null;
    description: string | null;
    price: number | string | null;
    duration_minutes: number | null;
    vat_included: boolean;
    vat_treatment: VatTreatment;
    pre_purchase: boolean;
  };
  return ((data ?? []) as Row[]).map((r) => ({
    name: r.name,
    category: r.category ?? "general",
    description: r.description,
    price: r.price === null ? null : Number(r.price),
    durationMinutes: r.duration_minutes ?? 60,
    vatIncluded: r.vat_included,
    vatTreatment: r.vat_treatment,
    prePurchase: r.pre_purchase,
  }));
}

// Returns the new ids so an undo can remove exactly what was added.
export async function insertServices(
  admin: Admin,
  locationId: string,
  rows: ServiceInsert[],
): Promise<{ error: string } | { ids: string[] }> {
  if (rows.length === 0) return { ids: [] };
  const { data, error } = await admin
    .from("services")
    .insert(
      rows.map((r) => ({
        location_id: locationId,
        name: r.name,
        category: r.category,
        price: r.price,
        duration_minutes: r.durationMinutes,
        vat_included: r.vatIncluded,
        vat_treatment: r.vatTreatment,
        ...(r.description ? { description: r.description } : {}),
        pre_purchase: r.prePurchase ?? false,
      })),
    )
    .select("id");
  if (error) return { error: error.message };
  return { ids: ((data ?? []) as { id: string }[]).map((r) => r.id) };
}

export async function deleteServices(admin: Admin, locationId: string, ids: string[]): Promise<WriteResult> {
  if (ids.length === 0) return { ok: true };
  const { error } = await admin.from("services").delete().eq("location_id", locationId).in("id", ids);
  return error ? { error: error.message } : { ok: true };
}

/**
 * Pricing and quote policies, as stored on the organization. The setup copilot
 * reads them before writing so an undo can put back exactly what was there.
 */
export type PolicyColumns = {
  labour_charge_rate: number | null;
  parts_markup_rules: unknown;
  quote_deposit_pct: number | null;
  quote_deposit_min_total: number | null;
  no_show_fee_pence: number | null;
  quote_validity_days: number | null;
};
export const POLICY_COLUMNS = ["labour_charge_rate", "parts_markup_rules", "quote_deposit_pct", "quote_deposit_min_total", "no_show_fee_pence", "quote_validity_days"] as const;

export async function readPolicies(admin: Admin, organizationId: string): Promise<PolicyColumns> {
  const { data } = await admin.from("organizations").select(POLICY_COLUMNS.join(", ")).eq("id", organizationId).maybeSingle();
  const row = (data ?? {}) as Partial<PolicyColumns>;
  return {
    labour_charge_rate: row.labour_charge_rate ?? null,
    parts_markup_rules: row.parts_markup_rules ?? null,
    quote_deposit_pct: row.quote_deposit_pct ?? null,
    quote_deposit_min_total: row.quote_deposit_min_total ?? null,
    no_show_fee_pence: row.no_show_fee_pence ?? null,
    quote_validity_days: row.quote_validity_days ?? null,
  };
}

/** Writes only the columns given. Values must already be normalised. */
export async function writePolicies(admin: Admin, organizationId: string, patch: Partial<PolicyColumns>): Promise<WriteResult> {
  if (Object.keys(patch).length === 0) return { ok: true };
  const { error } = await admin.from("organizations").update(patch).eq("id", organizationId);
  return error ? { error: error.message } : { ok: true };
}

/**
 * The labour charge-out rate, or null when unset. Read on its own (not part of
 * a wider select) so pages still load before migration 20261216220000 runs.
 */
export async function readLabourChargeRate(admin: Admin, organizationId: string): Promise<number | null> {
  const { data, error } = await admin.from("organizations").select("labour_charge_rate").eq("id", organizationId).maybeSingle();
  if (error) return null;
  const v = (data as { labour_charge_rate: number | string | null } | null)?.labour_charge_rate;
  return v === null || v === undefined ? null : Number(v);
}

/**
 * Smallest quote total (£ inc VAT) that takes a deposit, or null for every
 * quote. Read on its own so quotes still work before migration 20261221210000
 * runs (no garage can have a minimum then). Any other failure throws rather
 * than charging a deposit the garage may have ruled out.
 */
export async function readDepositMinTotal(admin: Admin, organizationId: string): Promise<number | null> {
  const { data, error } = await admin.from("organizations").select("quote_deposit_min_total").eq("id", organizationId).maybeSingle();
  if (error) {
    if (error.code === "42703" || error.code === "PGRST204") return null;
    throw new Error(`Couldn't read the deposit minimum: ${error.message}`);
  }
  const v = (data as { quote_deposit_min_total: number | string | null } | null)?.quote_deposit_min_total;
  return v === null || v === undefined ? null : Number(v);
}
