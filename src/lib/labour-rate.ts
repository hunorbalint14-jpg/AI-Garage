// Labour charge-out rate (organizations.labour_charge_rate, £/hour ex-VAT):
// prefills the unit price of a line when staff switch it to Labour. Pure and
// client-safe; the quote builders and the job's add-item form share it.

/**
 * The price to put on a line that has just become a labour line, or null to
 * leave it alone. Only a blank or zero price is filled, so a price staff
 * already typed (or a product's / service's price) is never overwritten.
 */
export function labourPrefillPrice(newType: string, currentPrice: string, rate: number | null | undefined): string | null {
  if (newType !== "labour" || rate === null || rate === undefined || !Number.isFinite(rate) || rate <= 0) return null;
  const t = currentPrice.trim();
  if (t !== "" && Number(t) !== 0) return null;
  return rate.toFixed(2);
}
