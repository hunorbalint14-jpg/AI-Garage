import { expect, it, vi } from "vitest";
import { DEFAULT_PERMISSIONS } from "@/app/staff/staff-members/constants";
import { requireStaffContext } from "@/lib/staff-context";
import { mockStaffContext, mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import CampaignsPage from "./page";

vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("sent away");
  },
}));
vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
// Reaching the database means the page let them in.
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("let in");
  },
}));
vi.mock("./broadcast-form", () => ({ BroadcastForm: () => null }));

it.each([
  ["a manager", mockStaffContextMember(DEFAULT_PERMISSIONS.manager), "let in"],
  ["an owner", mockStaffContext({ orgRole: "owner" }), "let in"],
  ["a mechanic", mockStaffContextMember(DEFAULT_PERMISSIONS.mechanic), "sent away"],
  ["an accountant", mockStaffContext({ orgRole: "accountant" }), "sent away"],
])("opens Campaigns only with the permission: %s", async (_who, ctx, outcome) => {
  vi.mocked(requireStaffContext).mockResolvedValue(ctx);
  await expect(CampaignsPage()).rejects.toThrow(outcome);
});
