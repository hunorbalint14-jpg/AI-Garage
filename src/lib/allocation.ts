const r2 = (n: number) => Math.round(n * 100) / 100;

/** What is still owed on an invoice: its total less payments already allocated to it. */
export function outstandingOf(inv: { total: number; amount_paid?: number | null }): number {
  return r2(Math.max(0, Number(inv.total) - Number(inv.amount_paid ?? 0)));
}
