import { afterAll, describe, expect, it } from "vitest";
import { stripe } from "@/lib/stripe";
import { closeTestGarage, createTestGarage } from "./test-garage";

// Contract check against Stripe's real API in TEST MODE: does Stripe still
// accept what "Connect Stripe" sends? Unit tests mock Stripe, so they can't
// notice Stripe changing its rules (Dec 2026: it began refusing
// `type: "express"` and no garage could connect).

describe("Connect Stripe against Stripe test mode", () => {
  let accountId: string | undefined;

  afterAll(() => closeTestGarage(accountId));

  it("creates a garage account with Stripe covering losses, then opens onboarding", async () => {
    const created = await createTestGarage();
    accountId = created.id;
    expect(created.livemode).toBe(false);

    const link = await stripe.accountLinks.create({
      account: created.id,
      refresh_url: "https://example.com/refresh",
      return_url: "https://example.com/return",
      type: "account_onboarding",
    });
    expect(link.url).toMatch(/^https:\/\/connect\.stripe\.com\//);

    // The app reads these three flags through the v1 endpoint.
    const account = await stripe.accounts.retrieve(created.id);
    expect(account).toMatchObject({
      charges_enabled: false,
      payouts_enabled: false,
      details_submitted: false,
      controller: {
        losses: { payments: "stripe" },
        fees: { payer: "account" },
        stripe_dashboard: { type: "express" },
      },
    });
  });
});
