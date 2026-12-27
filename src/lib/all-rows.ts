const PAGE = 1000; // Supabase returns no more than this per request

// Every row of a query, however many there are. Give the query a fixed order
// that ends in a unique column, or a row can move between pages and be missed.
export async function allRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  max = Infinity,
): Promise<T[]> {
  const rows: T[] = [];
  while (rows.length < max) {
    const size = Math.min(PAGE, max - rows.length);
    const { data, error } = await page(rows.length, rows.length + size - 1);
    if (error) throw new Error(error.message);
    const got = (data ?? []) as T[];
    rows.push(...got);
    if (got.length < size) break;
  }
  return rows;
}
