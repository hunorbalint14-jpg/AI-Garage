import { addressOneLine, garageLabel } from "@/lib/garage-identity";

// What a customer must be told about a service plan before paying (Digital
// Markets, Competition and Consumers Act 2024, Schedule 23) and in the receipt.
// plan-notices.ts sends the reminders on the days promised here.

/** Days before a renewal: a reminder goes out from `from`, and no later than `to` is promised. */
export const RENEWAL_REMINDER = { from: 10, to: 5 };
/** Yearly plans get this earlier reminder too. */
export const EARLY_REMINDER = { from: 30, to: 25 };
/** Monthly plans are reminded before every sixth renewal. */
export const MONTHLY_REMINDER_EVERY = 6;

const gbp = (pence: number) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(pence / 100);

export function planTerms(plan: {
  monthlyPence: number | null;
  annualPence: number | null;
  includesServices: boolean;
}): string[] {
  const { monthlyPence, annualPence, includesServices } = plan;
  const prices = [
    monthlyPence != null && `${gbp(monthlyPence)} a month`,
    annualPence != null && `${gbp(annualPence)} a year (${gbp(Math.round(annualPence / 12))} a month)`,
  ].filter(Boolean);
  const reminders = [
    monthlyPence != null &&
      `${RENEWAL_REMINDER.to} to ${RENEWAL_REMINDER.from} days before every sixth monthly payment`,
    annualPence != null &&
      `${EARLY_REMINDER.to} to ${EARLY_REMINDER.from} days and again ${RENEWAL_REMINDER.to} to ${RENEWAL_REMINDER.from} days before each yearly payment`,
  ].filter(Boolean);
  return [
    `The plan renews automatically until you cancel. You pay ${prices.join(" or ")} by card, starting today, and the price stays the same while you are on the plan.`,
    "There is no minimum term, so the least you can pay is one payment.",
    ...(includesServices
      ? [
          "Included services are free once your payments cover their normal price, and from 12 months after you join unless the garage starts them sooner.",
        ]
      : []),
    "Cancel at any time under Plans in your online account, with no notice. The plan stops straight away and you get back what you have paid, less the normal price of any included services you have used.",
    `That includes the 14 days after you join${annualPence != null ? ", and the 14 days after each yearly renewal" : ""}, when you have a legal right to change your mind.`,
    `We email a reminder ${reminders.join(", and ")}.`,
  ];
}

/** Who the plan is with, how to complain, and the customer's other rights. */
export function planTrader(garage: {
  orgName: string;
  locationName: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
}): string {
  const contact = [garageLabel(garage), addressOneLine(garage.address), garage.phone, garage.email].filter(Boolean).join(", ");
  return `Your plan is with ${contact}. Contact them with any question or complaint. Your usual legal rights about services not carried out with reasonable care are not affected.`;
}
