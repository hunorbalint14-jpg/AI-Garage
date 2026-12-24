import { afterAll, expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import "./test-garage"; // refuses a live key

// Does Stripe accept the checkout the Billing page opens for an AI top-up?
// Runs the app's own action; only the database and session are faked.

vi.mock("@/lib/staff-context", () => ({
  requireStaffContext: async () => ({
    orgRole: "owner",
    organization: { id: "o_1", name: "Contract Check Garage", slug: "contract-check" },
    user: { id: "u_1", email: "contract-check@example.com" },
  }),
}));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/ai-allowance", () => ({
  aiUsageThisMonth: async () => ({ tier: { receptionistConversations: 100 } }),
}));
const org = { id: "o_1", tenant_stripe_customer_id: null as string | null };
const db = createTableFake({ organizations: [org] });
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db.admin }));

const { stripe } = await import("@/lib/stripe");
const { AI_TOPUPS } = await import("@/lib/ai-topups");
const { startAiTopupCheckout } = await import("@/app/staff/settings/billing/actions");

afterAll(async () => {
  if (org.tenant_stripe_customer_id) await stripe.customers.del(org.tenant_stripe_customer_id);
});

it.each(["ai", "receptionist"] as const)("opens a card payment for the %s top-up", async (kind) => {
  const res = await startAiTopupCheckout(kind);
  expect(res).toEqual({ url: expect.stringMatching(/^https:\/\/checkout\.stripe\.com\//) });

  const customer = org.tenant_stripe_customer_id!;
  const [session] = (await stripe.checkout.sessions.list({ customer, limit: 1 })).data;
  expect(session).toMatchObject({
    livemode: false,
    mode: "payment",
    currency: "gbp",
    amount_total: AI_TOPUPS[kind].pricePence,
    payment_method_types: ["card"],
    metadata: { kind: "ai_topup", organization_id: "o_1", topup: kind },
  });
  await stripe.checkout.sessions.expire(session.id);
});
