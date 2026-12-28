/** What decides whether a booking's service can still be swapped. */
export type ServiceLock = {
  paid_at: string | null;
  covered_by_plan: boolean;
  from_quote_id: string | null;
  service: { pre_purchase: boolean } | null;
};

/** The price or the work was agreed for this service, so a swap would charge the wrong amount. Null when it can change. */
export function whyServiceIsFixed(booking: ServiceLock): string | null {
  if (booking.service?.pre_purchase) return "This is an inspection for a buyer, so the service can't be changed. Cancel it and make a new booking instead.";
  if (booking.paid_at) return "The customer has paid for this service, so it can't be changed. Add any extra work on the job card.";
  if (booking.covered_by_plan) return "This service is covered by the customer's plan, so it can't be changed. Add any extra work on the job card.";
  if (booking.from_quote_id) return "This booking comes from an approved quote, so the service can't be changed. Add any extra work on the job card.";
  return null;
}
