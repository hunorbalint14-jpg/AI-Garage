import { updateTag } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { locationCacheTag } from "@/lib/location-cache";
import { logAudit } from "@/lib/audit";

type Admin = ReturnType<typeof createAdminClient>;

// Single point that mutates a product's stock balance and records it. Clamps at
// zero, scopes to the location, and writes a product.stock_adjust audit row with
// the reason (manual | job_consumption | job_reopen | po_receipt). Reused by the
// manual adjust action and job-completion consumption (and later PO receipt), so
// every stock change is consistent + audited. Never throws — returns ok/false.
export async function applyStockDelta(
  admin: Admin,
  args: {
    productId: string;
    locationId: string;
    delta: number;
    reason: string;
    organizationId: string | null;
    actorUserId: string | null;
    actorEmail: string | null;
    jobId?: string | null;
  },
): Promise<{ ok: boolean; newQty?: number }> {
  if (!args.delta) return { ok: true };
  try {
    const { data, error } = await admin.rpc("adjust_stock", {
      p_product_id: args.productId,
      p_location_id: args.locationId,
      p_delta: args.delta,
    });
    const row = (data as { previous_qty: number; new_qty: number }[] | null)?.[0];
    if (error || !row) {
      console.error("[stock] not adjusted", { productId: args.productId, delta: args.delta, error });
      return { ok: false };
    }
    const { previous_qty: previous, new_qty: newQty } = row;

    // Every stock path funnels through here (manual adjust, job consumption,
    // PO receipt — all server actions, so updateTag is allowed), making this
    // the one bust point for the cached product list.
    updateTag(locationCacheTag("products", args.locationId));

    await logAudit({
      organizationId: args.organizationId,
      actorUserId: args.actorUserId,
      actorEmail: args.actorEmail,
      action: "product.stock_adjust",
      entityType: "product",
      entityId: args.productId,
      metadata: { delta: args.delta, previous_qty: previous, new_qty: newQty, reason: args.reason, job_id: args.jobId ?? null },
    });

    return { ok: true, newQty };
  } catch (err) {
    console.error("[stock] applyStockDelta failed", { productId: args.productId, err });
    return { ok: false };
  }
}
