import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

// Chats store the caller's number as Twilio sends it (+447…); staff type it
// however they like (07…, +44 (0)7…).
function twilioNumber(phone: string): string | null {
  const digits = phone.replace(/\D/g, "").replace(/^00/, "").replace(/^(440|0)/, "44");
  return digits ? `+${digits}` : null;
}

// Deletes a customer's AI receptionist chats, and the staff alerts that quote
// their number, at every branch. Call it before the customer row is cleared or
// deleted: a chat is only linked to the customer once it makes a booking, so
// the rest are found by phone number.
export async function removeReceptionistChats(
  admin: Admin,
  customer: { id: string; organization_id: string; phone: string | null },
): Promise<{ removed: number } | { error: string }> {
  const { data: locations, error: locError } = await admin
    .from("locations")
    .select("id")
    .eq("organization_id", customer.organization_id);
  if (locError) return { error: locError.message };
  const locationIds = (locations ?? []).map((l) => l.id as string);

  const chats = () => admin.from("receptionist_conversations").select("id").in("location_id", locationIds);
  const number = customer.phone ? twilioNumber(customer.phone) : null;
  const found = await Promise.all([
    chats().eq("customer_id", customer.id),
    // A chat already linked to someone else on the same number is theirs.
    ...(number ? [chats().eq("customer_phone", number).is("customer_id", null)] : []),
  ]);

  const ids: string[] = [];
  for (const { data, error } of found) {
    if (error) return { error: error.message };
    ids.push(...(data ?? []).map((c) => c.id as string));
  }
  if (ids.length === 0) return { removed: 0 };

  // Alerts first: they are found through the chat ids.
  const { error: alertError } = await admin
    .from("staff_notifications")
    .delete()
    .eq("entity_type", "receptionist_conversation")
    .in("entity_id", ids);
  if (alertError) return { error: alertError.message };

  const { error } = await admin.from("receptionist_conversations").delete().in("id", ids);
  return error ? { error: error.message } : { removed: ids.length };
}
