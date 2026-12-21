import { stripe } from "@/lib/stripe";
import { connectAccountParams } from "@/lib/stripe-connect-account";

const key = process.env.STRIPE_SECRET_KEY ?? "";
if (!/^(sk|rk)_test_/.test(key)) {
  throw new Error("Set STRIPE_TEST_SECRET_KEY to a Stripe TEST mode key. Live keys are refused.");
}

// A throwaway garage account, created exactly as "Connect Stripe" creates one.
export function createTestGarage() {
  return stripe.v2.core.accounts.create(
    connectAccountParams({
      organizationId: "stripe-contract-check",
      garageName: "Contract Check Garage",
      contactEmail: "contract-check@example.com",
    }),
  );
}

export async function closeTestGarage(accountId: string | undefined) {
  if (accountId) await stripe.v2.core.accounts.close(accountId, { applied_configurations: ["merchant"] });
}

// A garage that can already take cards. That needs Stripe's hosted onboarding,
// which robots can't complete, so this reuses a test garage someone onboarded
// by hand: the newest one on the platform's test mode.
export async function findChargeableTestGarage(): Promise<string> {
  for await (const account of stripe.accounts.list({ limit: 100 })) {
    if (account.charges_enabled) return account.id;
  }
  throw new Error("No test garage can take cards. Press Connect Stripe with test keys and finish Stripe's onboarding once.");
}
