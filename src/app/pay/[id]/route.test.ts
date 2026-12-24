import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/stripe", () => ({
  stripe: { checkout: { sessions: { create: vi.fn(async () => ({ id: "cs_1", url: "https://stripe.test/pay" })) } } },
  platformFeePence: vi.fn(() => 0),
  publicOrigin: vi.fn(() => "https://app.test"),
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { stripe } = await import("@/lib/stripe");
const { GET } = await import("./route");

const open = (invoice: object) => {
  const db = createTableFake({
    invoices: [
      {
        id: "i_1",
        invoice_number: "INV-1",
        status: "sent",
        total: 500,
        amount_paid: 0,
        customer: null,
        location: { slug: "b", organization: { name: "G", stripe_account_id: "acct_1", stripe_charges_enabled: true } },
        ...invoice,
      },
    ],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  return GET({ url: "https://app.test/pay/i_1" } as never, { params: Promise.resolve({ id: "i_1" }) });
};

beforeEach(() => vi.clearAllMocks());

describe("pay link", () => {
  it("charges only what is still owed after a part payment", async () => {
    await open({ amount_paid: 200 });
    const [session] = vi.mocked(stripe.checkout.sessions.create).mock.calls[0];
    expect(session!.line_items![0].price_data!.unit_amount).toBe(30000);
  });

  it.each(["draft", "refunded", "part_refunded"])("takes no money on a %s invoice", async (status) => {
    expect((await open({ status })).status).toBe(409);
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
});
