import { canFinance } from "@/lib/dashboard";
import { hasPermission } from "@/lib/permissions";
import type { StaffContext } from "@/lib/staff-context";

// Page-level gates for staff routes that the sidebar hides by permission.
// Hiding a nav item does not stop someone typing the URL, so each page (and
// its print twin under /api) must check the same permission (AI Scan alert
// #34).

/** Invoice list / detail / print and finance. Accountants are org-wide finance readers. */
export function canViewInvoices(ctx: StaffContext): boolean {
  return canFinance(ctx.orgRole, (key) => hasPermission(ctx, key), "invoices");
}

/**
 * Quote list / detail / print. These pages are the customer-response
 * pipeline (approved / declined, decline reasons, deposit paid), which is
 * exactly what quotes_approve_view grants.
 */
export function canViewQuotes(ctx: StaffContext): boolean {
  return hasPermission(ctx, "quotes_approve_view");
}

/** Creating or revising a quote. */
export function canDraftQuotes(ctx: StaffContext): boolean {
  return hasPermission(ctx, "quotes_draft");
}
