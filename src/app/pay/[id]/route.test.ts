import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/stripe", () => ({
  stripe: {
    checkout: { sessions: { create: vi.fn(async () => ({ id: "cs_1", url: "https://stripe.test/pay" })), retrieve: vi.fn(), expire: vi.fn() } },
  },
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

  const again = (session: object) => {
    vi.mocked(stripe.checkout.sessions.retrieve).mockResolvedValue({ id: "cs_0", payment_status: "unpaid", ...session } as never);
    return open({ stripe_checkout_session_id: "cs_0" });
  };

  it("sends a second visit to the payment page that is already open", async () => {
    const res = await again({ status: "open", url: "https://stripe.test/first", amount_total: 50000 });
    expect(res.headers.get("location")).toBe("https://stripe.test/first");
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("closes an open page that asks for the wrong amount", async () => {
    await again({ status: "open", url: "https://stripe.test/first", amount_total: 60000 });
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith("cs_0", {}, { stripeAccount: "acct_1" });
    expect(stripe.checkout.sessions.create).toHaveBeenCalledOnce();
  });

  it("doesn't take the money again while the first payment is on its way to us", async () => {
    const res = await again({ status: "complete", payment_status: "paid" });
    expect(res.headers.get("location")).toBe("https://app.test/pay/i_1/done?session_id=cs_0");
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("opens a new page when Stripe no longer knows the old one", async () => {
    vi.mocked(stripe.checkout.sessions.retrieve).mockRejectedValue(new Error("No such session"));
    expect((await open({ stripe_checkout_session_id: "cs_0" })).headers.get("location")).toBe("https://stripe.test/pay");
  });
});
