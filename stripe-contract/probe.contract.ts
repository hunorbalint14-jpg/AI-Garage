import { it } from "vitest";
import { stripe } from "@/lib/stripe";
import "./test-garage";

const log = (l: string, v: unknown) => console.log("PROBE", l, JSON.stringify(v));
const msg = (e: unknown) => (e as Error).message;
const person = { day: 1, month: 1, year: 1901 };
const addr = { line1: "address_full_match", city: "London", postal_code: "SW1A 1AA", country: "GB" };
const now = Math.floor(Date.now() / 1000);

async function tryCharge(label: string, id: string) {
  for (let i = 0; i < 8; i++) {
    const a = await stripe.accounts.retrieve(id);
    log(`${label} state`, { i, ce: a.charges_enabled, due: a.requirements?.currently_due, dis: a.requirements?.disabled_reason });
    if (a.charges_enabled) break;
    await new Promise((r) => setTimeout(r, 3000));
  }
  try {
    const pi = await stripe.paymentIntents.create(
      { amount: 1000, currency: "gbp", payment_method: "pm_card_bypassPending", allowed_payment_method_types: ["card"], confirm: true, application_fee_amount: 20 },
      { stripeAccount: id },
    );
    log(`${label} charge`, pi.status);
  } catch (e) { log(`${label} charge error`, msg(e)); }
}

it.concurrent("v2", async () => {
  try {
    const a = await stripe.v2.core.accounts.create({
      contact_email: "contract-check@example.com", contact_phone: "+442079460958", display_name: "Contract Check Garage", dashboard: "express",
      identity: {
        country: "gb", entity_type: "individual",
        individual: { given_name: "Test", surname: "Garage", email: "contract-check@example.com", phone: "+442079460958", date_of_birth: person, address: { ...addr, country: "gb" } },
        attestations: { terms_of_service: { account: { date: new Date().toISOString(), ip: "8.8.8.8" } } },
      },
      configuration: { merchant: { mcc: "7538", capabilities: { card_payments: { requested: true } } } },
      defaults: { currency: "gbp", responsibilities: { fees_collector: "stripe", losses_collector: "stripe" }, profile: { business_url: "https://ai-garage.co.uk", product_description: "Contract check" } },
    });
    await tryCharge("v2", a.id);
    log("v2 close", await stripe.v2.core.accounts.close(a.id, { applied_configurations: ["merchant"] }).then((x) => x.closed, msg));
  } catch (e) { log("v2 create error", msg(e)); }
});
