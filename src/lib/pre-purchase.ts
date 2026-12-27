// Pre-purchase inspections: shared by the staff check, the buyer's report and
// the server actions. Pure, so client components can import it.

export const VERDICTS = {
  no_major_problems: {
    label: "No major problems found",
    description: "We found nothing major in what we checked. Any smaller points are below.",
  },
  negotiate: {
    label: "Problems to negotiate on",
    description: "It needs work. Use the findings and costs below when you agree a price.",
  },
  serious_problems: {
    label: "Serious problems found",
    description: "We found problems that are unsafe or costly. Think carefully before buying.",
  },
} as const;

export type Verdict = keyof typeof VERDICTS;

export function isVerdict(v: unknown): v is Verdict {
  return typeof v === "string" && Object.hasOwn(VERDICTS, v);
}

/** Stored on inspections.vehicle_facts when the inspection starts. */
export type VehicleFacts = {
  /** Null when DVSA couldn't tell us, which is not the same as "no tests". */
  mot: {
    expiry: string | null;
    /** Newest first. */
    tests: { date: string; result: string; miles: number | null; defects: { text: string; type: string }[] }[];
  } | null;
  /** Null when DVSA doesn't know. */
  outstandingRecall: boolean | null;
};

/** Every reading lower than the one before it: the mileage may have been changed. */
export function mileageDrops(readings: { date: string; miles: number | null }[]) {
  const known = readings
    .filter((r): r is { date: string; miles: number } => r.miles !== null)
    .sort((a, b) => a.date.localeCompare(b.date));
  return known.slice(1).flatMap((to, i) => (to.miles < known[i].miles ? [{ from: known[i], to }] : []));
}

/** What stops a report going out, in words for the mechanic. Null when it's ready. */
export function unfinishedReason(items: { rag: string; not_checked_reason: string | null }[]): string | null {
  const left = items.filter((i) => i.rag === "not_checked" && !i.not_checked_reason?.trim()).length;
  if (left === 0) return null;
  return `${left} item${left === 1 ? "" : "s"} still need${left === 1 ? "s" : ""} a mark, or a reason ${left === 1 ? "it wasn't" : "they weren't"} checked.`;
}

/** What a buyer agrees to when booking without staff. Repeated in their confirmation. */
export const BUYER_TERMS = {
  sellerAgreed: "The seller has agreed to the inspection, and to the car being brought to the garage.",
  goAhead:
    "I have 14 days after booking to change my mind. Please do the inspection on the day I've booked, even if that's sooner. I understand I can't cancel once it's been done.",
} as const;

const VISIT_FEE_TERM = "If the mechanic has set off and the inspection can't go ahead, the call-out fee isn't refunded.";

/** The same two agreements, worded for a mechanic going to the seller. */
export function buyerTerms(visit: boolean): Record<keyof typeof BUYER_TERMS, string> {
  if (!visit) return BUYER_TERMS;
  return {
    sellerAgreed: "The seller has agreed to the inspection at this address, and to you having their name and phone number.",
    goAhead: `${BUYER_TERMS.goAhead} ${VISIT_FEE_TERM}`,
  };
}

export function hasBuyerAgreed(form: FormData): boolean {
  return Object.keys(BUYER_TERMS).every((name) => form.get(name) === "on");
}

/** For the buyer's confirmation: the law wants what they agreed to in writing. */
export const buyerTermsNote = (visit: boolean) => (visit ? `${BUYER_TERMS_NOTE} ${VISIT_FEE_TERM}` : BUYER_TERMS_NOTE);

const BUYER_TERMS_NOTE = `You confirmed that the seller has agreed to the inspection. You can cancel within 14 days of booking for a full refund, but not once the inspection has been done, because you asked for it to go ahead on the day you booked.`;

/** Dates are YYYY-MM-DD. A car without an MOT can't legally be driven to an inspection. */
export function motWarning(motExpiry: string | null, appointment: string, visit = false): string | null {
  if (!motExpiry || motExpiry >= appointment) return null;
  const date = new Date(motExpiry).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  if (visit) {
    return `This car's MOT ends on ${date}, before your appointment. We can still inspect it where it is, but we can't test drive it on the road.`;
  }
  return `This car's MOT ends on ${date}, before your appointment. Without one it can only be driven to a repair or a pre-booked MOT test, so check with the seller how it will get to the garage.`;
}
