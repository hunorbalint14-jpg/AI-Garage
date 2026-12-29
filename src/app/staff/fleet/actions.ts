"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";

export type FleetResult = { error: string } | { success: true };

export async function createFleetCompany(formData: FormData): Promise<{ error: string } | { id: string }> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "fleet")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const name = (formData.get("name") as string | null)?.trim();
  if (!name) return { error: "Company name is required." };

  const { data, error } = await admin.from("fleet_companies").insert({
    location_id: ctx.location.id,
    name,
    contact_name: (formData.get("contactName") as string | null)?.trim() || null,
    contact_email: (formData.get("contactEmail") as string | null)?.trim().toLowerCase() || null,
    contact_phone: (formData.get("contactPhone") as string | null)?.trim() || null,
    notes: (formData.get("notes") as string | null)?.trim() || null,
  }).select("id").single();

  if (error) return { error: error.message };

  revalidatePath("/staff/fleet");
  return { id: data.id };
}

export async function updateFleetCompany(companyId: string, formData: FormData): Promise<FleetResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "fleet")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const name = (formData.get("name") as string | null)?.trim();
  if (!name) return { error: "Company name is required." };

  const { error } = await admin.from("fleet_companies").update({
    name,
    contact_name: (formData.get("contactName") as string | null)?.trim() || null,
    contact_email: (formData.get("contactEmail") as string | null)?.trim().toLowerCase() || null,
    contact_phone: (formData.get("contactPhone") as string | null)?.trim() || null,
    notes: (formData.get("notes") as string | null)?.trim() || null,
  }).eq("id", companyId).eq("location_id", ctx.location.id);

  if (error) return { error: error.message };

  revalidatePath(`/staff/fleet/${companyId}`);
  revalidatePath("/staff/fleet");
  return { success: true };
}

export async function deleteFleetCompany(companyId: string): Promise<FleetResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "fleet")) return { error: "Permission denied." };
  const admin = createAdminClient();

  // Only this branch's fleet: check before unlinking anyone from it.
  const { data: company } = await admin
    .from("fleet_companies")
    .select("id")
    .eq("id", companyId)
    .eq("location_id", ctx.location.id)
    .maybeSingle();
  if (!company) return { error: "Fleet company not found." };

  // Unlink customers first
  await admin.from("customers").update({ fleet_company_id: null })
    .eq("fleet_company_id", companyId).eq("organization_id", ctx.organization.id);

  const { error } = await admin.from("fleet_companies").delete()
    .eq("id", companyId).eq("location_id", ctx.location.id);

  if (error) return { error: error.message };

  revalidatePath("/staff/fleet");
  redirect("/staff/fleet");
}

export async function assignCustomerToFleet(
  customerId: string,
  fleetCompanyId: string | null,
): Promise<FleetResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "fleet")) return { error: "Permission denied." };
  const admin = createAdminClient();

  // The fleet must be this branch's own: its detail page lists customers by
  // fleet_company_id alone, so a foreign id would put this garage's customers
  // and vehicles in another garage's fleet (AI Scan alert #58).
  if (fleetCompanyId) {
    const { data: company } = await admin
      .from("fleet_companies")
      .select("id")
      .eq("id", fleetCompanyId)
      .eq("location_id", ctx.location.id)
      .maybeSingle();
    if (!company) return { error: "Fleet company not found." };
  }

  let update = admin.from("customers")
    .update({ fleet_company_id: fleetCompanyId })
    .eq("id", customerId)
    .eq("organization_id", ctx.organization.id);
  // Adding never takes someone out of another fleet unseen.
  if (fleetCompanyId) update = update.is("fleet_company_id", null);
  const { data: updated, error } = await update.select("id");

  if (error) return { error: error.message };
  if (!updated?.length) {
    return { error: fleetCompanyId ? "This customer can't be added. If they are in another fleet, remove them there first." : "Customer not found." };
  }

  revalidatePath("/staff/fleet");
  revalidatePath("/staff/customers");
  return { success: true };
}
