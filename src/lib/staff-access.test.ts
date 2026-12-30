import { describe, it, expect } from "vitest";
import { mockStaffContext, mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { DEFAULT_PERMISSIONS } from "@/app/staff/staff-members/constants";
import { filterModulesForRole } from "@/components/staff/staff-modules";
import { canDraftQuotes, canViewInvoices, canViewQuotes } from "./staff-access";

// AI Scan alert #34: the sidebar hid invoices and quotes by permission, but the
// pages themselves only checked staff membership.

const asRole = (role: keyof typeof DEFAULT_PERMISSIONS) => mockStaffContextMember(DEFAULT_PERMISSIONS[role]);

describe("canViewInvoices", () => {
  it("lets owners, admins and accountants in", () => {
    expect(canViewInvoices(mockStaffContext({ orgRole: "owner" }))).toBe(true);
    expect(canViewInvoices(mockStaffContext({ orgRole: "admin" }))).toBe(true);
    expect(canViewInvoices(mockStaffContext({ orgRole: "accountant" }))).toBe(true);
  });

  it("follows the invoices permission for branch staff", () => {
    expect(canViewInvoices(asRole("service_advisor"))).toBe(true);
    expect(canViewInvoices(asRole("receptionist"))).toBe(true);
    expect(canViewInvoices(asRole("mechanic"))).toBe(false);
    expect(canViewInvoices(asRole("apprentice"))).toBe(false);
  });
});

describe("canViewQuotes / canDraftQuotes", () => {
  it("follows quotes_approve_view (customer responses) for viewing", () => {
    expect(canViewQuotes(asRole("mechanic"))).toBe(true);
    expect(canViewQuotes(asRole("receptionist"))).toBe(true);
    expect(canViewQuotes(asRole("apprentice"))).toBe(false);
    expect(canViewQuotes(asRole("parts"))).toBe(false);
    expect(canViewQuotes(mockStaffContextMember({ quotes_draft: true, quotes_approve_view: false }))).toBe(false);
  });

  it("follows quotes_draft for new / revise", () => {
    expect(canDraftQuotes(asRole("mechanic"))).toBe(true);
    expect(canDraftQuotes(asRole("receptionist"))).toBe(false);
  });

  it("accountants have no quote access (finance allow-list only)", () => {
    expect(canViewQuotes(mockStaffContext({ orgRole: "accountant" }))).toBe(false);
  });
});

describe("sidebar agrees with the page gates", () => {
  const navKeys = (ctx: ReturnType<typeof mockStaffContext>) =>
    filterModulesForRole(ctx).flatMap((m) => m.items.map((i) => i.key));

  it.each(Object.keys(DEFAULT_PERMISSIONS) as (keyof typeof DEFAULT_PERMISSIONS)[])("%s", (role) => {
    const ctx = asRole(role);
    const keys = navKeys(ctx);
    expect(keys.includes("quotes")).toBe(canViewQuotes(ctx));
    expect(keys.includes("invoices")).toBe(canViewInvoices(ctx));
  });

  it("Billing is for the owner, Audit log for owners and admins", () => {
    const seen = (ctx: ReturnType<typeof mockStaffContext>) => navKeys(ctx).filter((k) => k === "billing" || k === "audit");
    expect(seen(mockStaffContext({ orgRole: "owner" }))).toEqual(["billing", "audit"]);
    expect(seen(mockStaffContext({ orgRole: "admin" }))).toEqual(["audit"]);
    expect(seen(asRole("manager"))).toEqual([]);
    expect(seen(asRole("bookkeeper"))).toEqual([]);
  });
});
