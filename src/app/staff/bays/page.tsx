import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasPermission } from "@/lib/permissions";
import { PageHeader } from "@/components/staff/page-header";
import { BayManager } from "./bay-manager";

export const metadata = { title: "Bays" };

export default async function BaysPage() {
  const ctx = await requireStaffContext();

  if (!hasPermission(ctx, "bays")) {
    return (
      <p className="text-sm text-muted-foreground">
        You can&apos;t change bays. Ask an owner or admin to give you access.
      </p>
    );
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("bays")
    .select("id, name, description, sort_order")
    .eq("location_id", ctx.location.id)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw new Error(`bays: ${error.message}`);

  return (
    <div className="flex flex-col gap-6 max-w-2xl">
      <PageHeader
        title="Bays"
        description="Configure workshop bays. Assign bookings to a bay to see them as separate rows in the day schedule."
      />
      <BayManager bays={data ?? []} />
    </div>
  );
}
