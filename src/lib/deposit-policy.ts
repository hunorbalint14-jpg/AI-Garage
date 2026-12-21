// When accepting a quote takes a deposit. Pure, so the quote page previews
// exactly what the approve actions charge.

/**
 * The deposit percent for a quote approved at `total` (£ inc VAT, only the
 * lines the customer ticked). 0 = no deposit: either none is set, or the total
 * is under the garage's minimum. A null minimum means every quote.
 */
export function depositPctForTotal(pct: number | null | undefined, minTotal: number | null | undefined, total: number): number {
  const p = Number(pct ?? 0);
  if (!(p > 0)) return 0;
  if (minTotal !== null && minTotal !== undefined && total < Number(minTotal)) return 0;
  return p;
}
