import { describe, it, expect, vi, beforeEach } from "vitest";
import type Stripe from "stripe";

vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(async () => ({ success: true, messageId: "m_1" })),
  tenantBookingUrl: vi.fn(() => "https://slug.example/staff/settings/billing"),
  renderBrandedEmail: vi.fn(() => "<html>receipt</html>"),
  paragraphsToHtml: vi.fn((t: string) => `<p>${t}</p>`),
}));
vi.mock("@/lib/stripe", () => ({ stripe: { customers: { retrieve: vi.fn() } } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const { sendEmail } = await import("@/lib/email");
const { sendAiTopupReceipt, sendServicePlanReceipt } = await import("./subscription-receipts");

// Minimal admin double: returns canned rows keyed by table name. Supports the
// chained select/eq/maybeSingle calls the receipt code makes.
function fakeAdmin(rows: Record<string, unknown>) {
  const make = (table: string) => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      limit: () => builder,
      maybeSingle: async () => ({ data: rows[table] ?? null }),
      then: (done: (r: unknown) => unknown) => Promise.resolve({ data: rows[table] ?? null, error: null }).then(done),
    };
    return builder;
  };
  return { from: (table: string) => make(table) } as never;
}

// A service_plan subscription as Stripe would hand it to the webhook.
function servicePlanSub(): Stripe.Subscription {
  return {
    id: "sub_123",
    status: "active",
    metadata: { service_plan_id: "plan_1", customer_id: "cust_1", location_id: "loc_1" },
    items: { data: [{ price: { unit_amount: 1999, recurring: { interval: "month" } } }] },
  } as unknown as Stripe.Subscription;
}

const rows = {
  customers: { full_name: "Jane Driver", email: "jane@example.com" },
  service_plans: { name: "Gold Membership" },
  locations: { name: "Smith Motors", organization: { name: "Smith Motors", logo_url: null, primary_color: "#22c55e" } },
};

beforeEach(() => vi.clearAllMocks());

describe("sendServicePlanReceipt", () => {
  it("emails the receipt to the customer's address", async () => {
    await sendServicePlanReceipt(fakeAdmin(rows), servicePlanSub());

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendEmail).mock.calls[0][0]).toMatchObject({ to: "jane@example.com" });
  });

  it("repeats what the plan covers, its terms and who it is with", async () => {
    await sendServicePlanReceipt(
      fakeAdmin({
        ...rows,
        service_plan_items: [{ quantity_per_period: 1, service: { name: "MOT" } }],
        locations: {
          name: "Camden",
          address: "1 High St",
          reply_email: "camden@example.com",
          organization: { ...rows.locations.organization, phone: "020 7946 0000" },
        },
      }),
      servicePlanSub(),
    );

    const { text } = vi.mocked(sendEmail).mock.calls[0][0];
    expect(text).toContain("Each payment covers 1× MOT.");
    expect(text).toContain("£19.99 a month by card");
    expect(text).toMatch(/Your plan is with .*Camden, 1 High St, 020 7946 0000, camden@example\.com\. .*complaint/);
  });

  it("logs (does not throw) when delivery fails", async () => {
    vi.mocked(sendEmail).mockResolvedValueOnce({ success: false, error: "Resend rejected" });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(sendServicePlanReceipt(fakeAdmin(rows), servicePlanSub())).resolves.toBeUndefined();

    expect(errSpy).toHaveBeenCalledWith(
      "[receipts] service plan: sendEmail failed",
      expect.objectContaining({ sub: "sub_123", to: "jane@example.com", error: "Resend rejected" }),
    );
    errSpy.mockRestore();
  });

  it("skips sending when the customer has no email", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await sendServicePlanReceipt(fakeAdmin({ ...rows, customers: { full_name: "No Email", email: null } }), servicePlanSub());

    expect(sendEmail).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });
});

describe("sendAiTopupReceipt", () => {
  const topup = { organizationId: "o_1", name: "1,000 AI uses", pricePence: 500, email: "owner@example.com" };
  const org = { organizations: { name: "Smith Motors", slug: "smith-motors" } };

  it("tells the owner what they bought and what they paid", async () => {
    await sendAiTopupReceipt(fakeAdmin(org), topup);

    const email = vi.mocked(sendEmail).mock.calls[0][0];
    expect(email.to).toBe("owner@example.com");
    expect(email.text).toContain("Smith Motors");
    expect(email.text).toContain("1,000 AI uses");
    expect(email.text).toContain("£5.00");
  });

  it("never throws, so a failed email can't undo a paid top-up", async () => {
    vi.mocked(sendEmail).mockRejectedValueOnce(new Error("Resend is down"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(sendAiTopupReceipt(fakeAdmin(org), topup)).resolves.toBeUndefined();
    errSpy.mockRestore();
  });
});
