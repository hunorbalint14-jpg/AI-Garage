import { expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

const create = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ stripe: { checkout: { sessions: { create } } }, tenantOrigin: vi.fn() }));
vi.mock("@/lib/plan-invites", () => ({
  verifyPlanInviteAccess: vi.fn(async () => ({
    ok: true,
    invite: { id: "inv_1", service_plan_id: "sp_1", location_id: "l_1", customer_id: null },
  })),
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { acceptPlanInvite } = await import("./actions");

it("charges the garage's own platform fee on a plan bought from an invite", async () => {
  const organization = {
    id: "o_1",
    slug: "smith",
    stripe_account_id: "acct_1",
    stripe_charges_enabled: true,
    tenant_plan: "pro",
    tenant_subscription_status: "active",
  };
  const db = createTableFake({
    service_plans: [{ id: "sp_1", location_id: "l_1", active: true, price_monthly_pence: 1999, stripe_price_monthly_id: "price_1" }],
    locations: [{ id: "l_1", slug: "main", organization }],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  create.mockResolvedValue({ id: "cs_1", url: "https://pay.test" });
  expect(await acceptPlanInvite("slug", "token", "month")).toEqual({ url: "https://pay.test" });
  expect(create.mock.calls[0][0]).toMatchObject({ subscription_data: { application_fee_percent: 1 } });
});
