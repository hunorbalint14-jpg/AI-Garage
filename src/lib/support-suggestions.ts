// Suggestion chips in the support widget; key = first path segment after
// /staff, "" = the dashboard and any page without its own.
// Each needs a manual or knowledge base section that answers it
// (support-assist.test.ts), or the assistant sends staff off to raise a ticket.
export const SUGGESTIONS: Record<string, string[]> = {
  "": ["Why is a vehicle in the attention queue?", "How does a booking become a paid invoice?", "Change Saturday opening hours"],
  bookings: ["Why can't I book outside business hours?", "How do bays map to the calendar?"],
  quotes: ["How do quote reminders send?", "Convert an approved quote to a booking"],
};
