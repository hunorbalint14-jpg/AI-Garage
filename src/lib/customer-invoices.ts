import type { SupabaseClient } from "@supabase/supabase-js";

// Invoices must be kept for tax, along with who they were for, so a customer
// who has any can't be deleted. Returns why not, or null when they can be.
export async function invoicesBlockDeletion(admin: SupabaseClient, customerId: string): Promise<string | null> {
  const { count, error } = await admin
    .from("invoices")
    .select("id", { count: "exact", head: true })
    .eq("customer_id", customerId);
  if (error || count === null) return "Could not check the customer's invoices. Try again.";
  return count > 0
    ? "This customer has invoices, which must be kept for tax. An owner or admin can use \"Erase personal details\" under Compliance to remove their personal details instead."
    : null;
}
