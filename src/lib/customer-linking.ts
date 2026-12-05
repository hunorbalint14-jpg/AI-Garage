// When a signed-in account may be tied to a customer record.
//
// Customer records are found by email in several places (booking widget,
// portal, invoice print). An email typed into a form proves nothing, and a
// record already linked to one account must never open for another. These
// two checks are the whole rule (AI Scan alerts #8, #15).

// Case-insensitive email equality; false when either side is missing.
export function sameEmail(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a ?? "").trim().toLowerCase();
  const y = (b ?? "").trim().toLowerCase();
  return x.length > 0 && x === y;
}

// A customer row found by the session's email belongs to this user when it is
// still unlinked or already linked to them. A row linked to a DIFFERENT account
// (e.g. staff changed the record's email) does not.
export function customerBelongsToUser(row: { user_id: string | null }, userId: string): boolean {
  return row.user_id === null || row.user_id === userId;
}

// What a public booking may write onto an EXISTING customer record it found by
// the typed email. `linkUserId` is the signed-in user only when their account
// email is the booking email (see sameEmail), otherwise null.
//
// Only that owner may add contact details. An anonymous booker could otherwise
// plant their own phone on someone else's record and receive that customer's
// future SMS / WhatsApp, quote-approval links included (AI Scan alert #42).
export function bookingUpdatesForExistingCustomer(
  existing: { phone: string | null; user_id: string | null },
  booking: { linkUserId: string | null; phone: string | null },
): { phone?: string; user_id?: string } {
  const updates: { phone?: string; user_id?: string } = {};
  const { linkUserId, phone } = booking;
  if (!linkUserId || !customerBelongsToUser(existing, linkUserId)) return updates;
  if (!existing.phone && phone) updates.phone = phone;
  if (!existing.user_id) updates.user_id = linkUserId;
  return updates;
}
