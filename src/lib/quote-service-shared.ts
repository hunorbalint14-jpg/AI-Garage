// Pure half of quote-service.ts, importable from client components (the other
// half pulls in the service-role Supabase client, which must stay server-only).
// Keep this module dependency-free.

export type QuoteItemInput = {
  description: string;
  type: "part" | "labour" | "other";
  quantity: number;
  unit_price: number;
  product_id?: string | null;
  /** No VAT on this line, e.g. an MOT test fee. */
  no_vat?: boolean;
};

// The standard VAT rate (%). A new quote takes the garage's own rate, which is 0
// when it isn't VAT registered; once the row exists, `quotes.vat_rate` is the
// source of truth, 0 included. Never assume 20 on read/approve.
export const DEFAULT_VAT_RATE = 20;

/** Shown after a line that carries no VAT, so the VAT row adds up for the reader. */
export const noVatLabel = (line: { no_vat?: boolean }) => (line.no_vat ? " (no VAT)" : "");

const CHANNEL_WORDS: Record<string, string> = { sms: "text", whatsapp: "WhatsApp" };

/** ["email", "sms"] as "email and text". */
export const channelWords = (channels: string[]) =>
  new Intl.ListFormat("en-GB").format(channels.map((c) => CHANNEL_WORDS[c] ?? c));

// Subtotal / VAT / total from line items at a given VAT percentage. The rate is
// always passed in (from the quote row, or the garage's own rate at creation).
export function computeTotals(
  items: Pick<QuoteItemInput, "quantity" | "unit_price" | "no_vat">[],
  vatRate: number = DEFAULT_VAT_RATE,
): { subtotal: number; vat: number; total: number } {
  const net = (lines: typeof items) =>
    Math.round(lines.reduce((sum, it) => sum + Number(it.quantity || 0) * Number(it.unit_price || 0), 0) * 100) / 100;
  const subtotalRounded = net(items);
  const vat = Math.round(net(items.filter((it) => !it.no_vat)) * vatRate) / 100;
  const total = Math.round((subtotalRounded + vat) * 100) / 100;
  return { subtotal: subtotalRounded, vat, total };
}

/** Why a health check line is needed, for the customer to read under it. Older quotes used this text as the line itself. */
export function findingNote(line: { description: string; finding?: { customer_summary: string | null } | null }): string | null {
  const note = line.finding?.customer_summary?.trim();
  return note && note !== line.description.trim() ? note : null;
}
