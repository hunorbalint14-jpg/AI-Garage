"use server";

import { revalidatePath } from "next/cache";
import { requireStaffContext, type StaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { ensurePlanStripePrices, type ServicePlanRow } from "@/lib/service-plans";

export type PlanResult = { error: string } | { success: true };

function requireOwner(ctx: StaffContext) {
  if (!hasPermission(ctx, "services")) throw new Error("Permission denied.");
}

function parsePence(v: FormDataEntryValue | null): number | null {
  const s = (v as string | null)?.trim();
  if (!s) return null;
  const f = parseFloat(s);
  if (!Number.isFinite(f) || f < 0) return null;
  return Math.round(f * 100);
}

// Read the member-discount config from the form. Normalises to 'none' when the
// value is zero/blank; clamps a percentage to 100.
function parseDiscount(formData: FormData): { discount_type: "none" | "percent" | "fixed"; discount_value: number } {
  const type = (formData.get("discountType") as string | null) ?? "none";
  const raw = parseFloat((formData.get("discountValue") as string | null)?.trim() || "0");
  const value = Number.isFinite(raw) && raw > 0 ? raw : 0;
  if (value <= 0) return { discount_type: "none", discount_value: 0 };
  if (type === "percent") return { discount_type: "percent", discount_value: Math.min(100, value) };
  if (type === "fixed") return { discount_type: "fixed", discount_value: value };
  return { discount_type: "none", discount_value: 0 };
}

type Admin = ReturnType<typeof createAdminClient>;

type PlanItem = { service_id: string; quantity_per_period: number };

// The included services on the form, checked against the plan's own branch
// (which may not be the one the person is in). Null means the form had no
// services to choose from, so the plan's list stays as it is.
async function readPlanItems(
  admin: Admin,
  locationId: string,
  formData: FormData,
): Promise<{ error: string } | { items: PlanItem[] | null }> {
  const raw = formData.get("includedServices");
  if (typeof raw !== "string") return { items: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  if (!Array.isArray(parsed)) return { error: "The included services couldn't be read. Reload the page and try again." };

  const byId = new Map<string, number>();
  for (const x of parsed) {
    const sid = (x as PlanItem | null)?.service_id;
    const qty = Number((x as PlanItem | null)?.quantity_per_period);
    if (typeof sid === "string" && Number.isFinite(qty) && qty > 0) {
      byId.set(sid, Math.max(1, Math.round(qty)));
    }
  }

  const ids = [...byId.keys()];
  if (ids.length) {
    const { data, error } = await admin.from("services").select("id").eq("location_id", locationId).in("id", ids);
    if (error) return { error: "The included services couldn't be checked. Try again." };
    if ((data ?? []).length !== ids.length) {
      return { error: "An included service is no longer offered at this plan's branch. Reload the page and try again." };
    }
  }
  return { items: ids.map((id) => ({ service_id: id, quantity_per_period: byId.get(id)! })) };
}

// Adds the new list before removing the old one, so a failure never empties a plan.
async function savePlanItems(admin: Admin, planId: string, items: PlanItem[] | null): Promise<boolean> {
  if (!items) return true;
  const { data: old, error: readErr } = await admin.from("service_plan_items").select("id").eq("service_plan_id", planId);
  if (readErr) return false;
  if (items.length) {
    const { error } = await admin.from("service_plan_items").insert(items.map((it) => ({ service_plan_id: planId, ...it })));
    if (error) return false;
  }
  const oldIds = ((old ?? []) as { id: string }[]).map((r) => r.id);
  if (!oldIds.length) return true;
  const { error } = await admin.from("service_plan_items").delete().in("id", oldIds);
  return !error;
}

// Best-effort: create the plan's Stripe Product + Price(s) on the connected
// account if the garage has finished Stripe onboarding. Failure isn't fatal —
// prices are also ensured lazily at subscribe time.
async function tryEnsurePrices(admin: Admin, organizationId: string, plan: ServicePlanRow) {
  const { data: org } = await admin
    .from("organizations")
    .select("stripe_account_id, stripe_charges_enabled")
    .eq("id", organizationId)
    .maybeSingle();
  const o = org as { stripe_account_id: string | null; stripe_charges_enabled: boolean | null } | null;
  if (!o?.stripe_account_id || !o.stripe_charges_enabled) return;
  try {
    await ensurePlanStripePrices(admin, plan, o.stripe_account_id);
  } catch (err) {
    console.error("[plans] ensurePlanStripePrices failed (deferred to subscribe time)", err);
  }
}

// Create or edit a plan. Prices are set at creation and are immutable on edit —
// Stripe Prices can't be changed in place, so editing only touches name +
// description (create a new plan to reprice).
export async function upsertServicePlan(formData: FormData, planId?: string): Promise<PlanResult> {
  const ctx = await requireStaffContext();
  try {
    requireOwner(ctx);
  } catch (e) {
    return { error: (e as Error).message };
  }
  const admin = createAdminClient();

  const name = (formData.get("name") as string | null)?.trim();
  const description = (formData.get("description") as string | null)?.trim() || null;
  if (!name) return { error: "Plan name is required." };

  const discount = parseDiscount(formData);

  if (planId) {
    // Without this check a foreign planId would reach savePlanItems and replace
    // another garage's included services (AI Scan alert #16).
    const { data: plan } = await admin
      .from("service_plans")
      .select("location_id")
      .eq("id", planId)
      .eq("organization_id", ctx.organization.id)
      .maybeSingle();
    if (!plan) return { error: "Plan not found." };
    const included = await readPlanItems(admin, (plan as { location_id: string }).location_id, formData);
    if ("error" in included) return included;

    const { error } = await admin
      .from("service_plans")
      .update({ name, description, ...discount })
      .eq("id", planId)
      .eq("organization_id", ctx.organization.id);
    if (error) return { error: error.message };

    if (!(await savePlanItems(admin, planId, included.items))) {
      return { error: "The included services didn't save. Try again." };
    }

    await logAudit({
      organizationId: ctx.organization.id,
      actorUserId: ctx.user.id,
      actorEmail: ctx.user.email ?? null,
      action: "service_plan.upsert",
      entityType: "service_plan",
      entityId: planId,
      metadata: { mode: "update", name, ...discount },
    });
    revalidatePath("/staff/plans");
    return { success: true };
  }

  const monthly = parsePence(formData.get("priceMonthly"));
  const annual = parsePence(formData.get("priceAnnual"));
  if (monthly == null && annual == null) {
    return { error: "Set a monthly and/or annual price." };
  }
  const included = await readPlanItems(admin, ctx.location.id, formData);
  if ("error" in included) return included;

  const { data, error } = await admin
    .from("service_plans")
    .insert({
      location_id: ctx.location.id,
      name,
      description,
      price_monthly_pence: monthly,
      price_annual_pence: annual,
      discount_type: discount.discount_type,
      discount_value: discount.discount_value,
      created_by: ctx.user.id,
    })
    .select(
      "id, location_id, name, description, price_monthly_pence, price_annual_pence, stripe_product_id, stripe_price_monthly_id, stripe_price_annual_id, active, discount_type, discount_value",
    )
    .single();
  if (error || !data) return { error: error?.message ?? "Could not create the plan." };

  const itemsSaved = await savePlanItems(admin, data.id, included.items);
  await tryEnsurePrices(admin, ctx.organization.id, data as ServicePlanRow);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "service_plan.upsert",
    entityType: "service_plan",
    entityId: data.id,
    metadata: { mode: "create", name, price_monthly_pence: monthly, price_annual_pence: annual },
  });

  revalidatePath("/staff/plans");
  if (!itemsSaved) return { error: "The plan was created, but its included services didn't save. Edit the plan to add them." };
  return { success: true };
}

export async function togglePlanActive(planId: string, active: boolean): Promise<PlanResult> {
  const ctx = await requireStaffContext();
  try {
    requireOwner(ctx);
  } catch (e) {
    return { error: (e as Error).message };
  }
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("service_plans")
    .update({ active })
    .eq("id", planId)
    .eq("organization_id", ctx.organization.id)
    .select(
      "id, location_id, name, description, price_monthly_pence, price_annual_pence, stripe_product_id, stripe_price_monthly_id, stripe_price_annual_id, active, discount_type, discount_value",
    )
    .single();
  if (error || !data) return { error: error?.message ?? "Plan not found." };

  // Make sure an activated plan is subscribe-ready (Stripe prices exist).
  if (active) await tryEnsurePrices(admin, ctx.organization.id, data as ServicePlanRow);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "service_plan.upsert",
    entityType: "service_plan",
    entityId: planId,
    metadata: { mode: "toggle_active", active },
  });

  revalidatePath("/staff/plans");
  return { success: true };
}

export async function deleteServicePlan(planId: string): Promise<PlanResult> {
  const ctx = await requireStaffContext();
  try {
    requireOwner(ctx);
  } catch (e) {
    return { error: (e as Error).message };
  }
  const admin = createAdminClient();

  // Block deletion while live subscriptions still bill against the plan —
  // deactivate instead so the membership keeps renewing until cancelled.
  const { count } = await admin
    .from("plan_subscriptions")
    .select("id", { count: "exact", head: true })
    .eq("service_plan_id", planId)
    .in("status", ["active", "trialing", "past_due"]);
  if (count && count > 0) {
    return { error: "This plan has active subscribers. Deactivate it instead." };
  }

  const { error } = await admin
    .from("service_plans")
    .delete()
    .eq("id", planId)
    .eq("organization_id", ctx.organization.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "service_plan.delete",
    entityType: "service_plan",
    entityId: planId,
  });

  revalidatePath("/staff/plans");
  return { success: true };
}
