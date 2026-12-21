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
