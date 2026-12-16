import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { findSlugConflict } from "@/lib/slug-availability";
import { tierFor, tenantBillingActive, TIERS, type OrgBilling } from "@/lib/tenant-plans";

// Creating a branch (location), shared by Settings → Locations and the setup
// copilot. New branches start PRELIVE (live_at unset), so opening a second
// site can't message anyone until the owner goes live there (#585).

type Admin = ReturnType<typeof createAdminClient>;

/** URL-safe slug fragment from a branch name. */
export function slugifyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30);
}

// Owners don't type a subdomain: it's the org slug + branch name, de-duped
// against the shared slug namespace (orgs + locations + retired slugs).
export async function generateLocationSlug(admin: Admin, orgSlug: string, name: string): Promise<string> {
  const namePart = slugifyName(name) || "branch";
  const base = `${orgSlug}-${namePart}`.replace(/^-+|-+$/g, "").slice(0, 50) || namePart;
  let candidate = base;
  for (let n = 2; await findSlugConflict(admin, candidate); n++) {
    candidate = `${base}-${n}`;
  }
  return candidate;
}

/** Branches the org's plan includes (lapsed billing falls back to Starter's cap). */
export function includedLocations(billing: OrgBilling): number {
  return (tenantBillingActive(billing) ? tierFor(billing) : TIERS.starter).maxLocations;
}

export async function countLocations(admin: Admin, organizationId: string): Promise<number> {
  const { count } = await admin.from("locations").select("id", { count: "exact", head: true }).eq("organization_id", organizationId);
  return count ?? 0;
}

/**
 * Insert prelive branches with generated slugs. The caller has checked the
 * owner and the plan's limit. Returns the new ids in order.
 */
export async function insertBranches(
  admin: Admin,
  org: { id: string; slug: string },
  branches: { name: string; address: string | null }[],
): Promise<{ error: string } | { ids: string[] }> {
  const ids: string[] = [];
  for (const b of branches) {
    const slug = await generateLocationSlug(admin, org.slug, b.name);
    const { data, error } = await admin
      .from("locations")
      .insert({ organization_id: org.id, slug, name: b.name, address: b.address })
      .select("id")
      .single();
    if (error || !data) return { error: error?.message ?? "Couldn't add the branch." };
    ids.push((data as { id: string }).id);
  }
  return { ids };
}
