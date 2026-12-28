import { beforeEach, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";

// Stripe's real signature check, no network.
const stripe = new Stripe("sk_test_x");
vi.mock("@/lib/stripe", () => ({ stripe }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/platform/webhooks", () => ({ recordWebhookDelivery: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { createTableFake } = await import("@/test/helpers/table-fake");
const { POST } = await import("./route");

const deliver = async (secret: string) => {
  const body = JSON.stringify({ id: "evt_1", object: "event", type: "ping", livemode: false, data: { object: {} } });
  const res = await POST(
    new Request("https://app.example/api/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": stripe.webhooks.generateTestHeaderString({ payload: body, secret }) },
      body,
    }) as never,
  );
  return res.status;
};

beforeEach(() => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_connect");
  vi.stubEnv("STRIPE_PLATFORM_WEBHOOK_SECRET", "whsec_platform");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(createAdminClient).mockReturnValue(createTableFake({ stripe_webhook_events: [] }).admin as never);
});

describe("stripe webhook signatures", () => {
  it("accepts both of our Stripe endpoints and nothing else", async () => {
    expect(await deliver("whsec_connect")).toBe(200);
    expect(await deliver("whsec_platform")).toBe(200);
    expect(await deliver("whsec_other")).toBe(400);
  });

  it("refuses our own account's endpoint until its secret is set", async () => {
    vi.stubEnv("STRIPE_PLATFORM_WEBHOOK_SECRET", "");
    expect(await deliver("whsec_platform")).toBe(400);
    expect(await deliver("whsec_connect")).toBe(200);
  });
});
