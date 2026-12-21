import type Stripe from "stripe";

/**
 * What we ask Stripe for when a garage connects. Shared with the Stripe
 * contract check (stripe-contract/), which sends the same request to Stripe's
 * test mode every day, so keep account settings here and not in the caller.
 *
 * Accounts v2: Stripe no longer lets us create `type: "express"` accounts,
 * which made the platform liable for a garage's negative balance. Stripe now
 * carries that risk (Managed Risk) and bills its fees straight to the garage;
 * our application fee is unchanged. Responsibilities can't be edited after
 * creation. The v1 calls elsewhere (account links, login links, retrieve,
 * account.updated) accept v2 accounts.
 */
export function connectAccountParams(opts: {
  organizationId: string;
  garageName: string;
  contactEmail?: string;
}): Stripe.V2.Core.AccountCreateParams {
  return {
    display_name: opts.garageName,
    contact_email: opts.contactEmail,
    dashboard: "express",
    identity: { country: "gb", entity_type: "company" },
    defaults: {
      currency: "gbp",
      profile: {
        doing_business_as: opts.garageName,
        product_description: "Vehicle servicing, MOT and repair work invoiced through AI Garage.",
      },
      responsibilities: { fees_collector: "stripe", losses_collector: "stripe" },
    },
    configuration: {
      merchant: {
        mcc: "7549", // Towing / automotive services
        capabilities: { card_payments: { requested: true } },
      },
    },
    metadata: { organization_id: opts.organizationId },
  };
}
