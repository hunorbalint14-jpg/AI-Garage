import { requireStaffContext, type StaffContext } from "@/lib/staff-context";

// Route handlers that act for the whole organisation: accounting OAuth "begin"
// (QuickBooks, Xero, Sage) and Stripe Connect onboarding links. They used to
// check only the Supabase user plus an org_users row, skipping the MFA gate
// every staff server action gets, so an owner's password alone could connect
// an attacker's accounting company or open the payout account's onboarding
// (AI Scan alerts #67, #68).
//
// requireStaffContext redirects to /staff/login when signed out and to
// /staff/mfa while a passkey step-up is owed. The organisation is this
// tenant's (the subdomain), not "whichever org_users row came back first".
// Owners and admins only, and only real members: platform-operator access
// doesn't extend to connecting a garage's money accounts.
//
// Returns null when the caller is signed in but not allowed.
//
// Not a "use server" module.
export async function requireOrgAdminForRoute(): Promise<StaffContext | null> {
  const ctx = await requireStaffContext();
  if (ctx.platformAccess) return null;
  return ctx.orgRole === "owner" || ctx.orgRole === "admin" ? ctx : null;
}
