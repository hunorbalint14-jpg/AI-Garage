import { vi } from "vitest";

// In-memory stand-in for the service-role Supabase client that APPLIES query
// filters, unlike createSupabaseMock (one canned payload for every query).
// Use it when a test depends on which rows match: tenant scoping, "is this
// user a member of that org", zero-row updates.
//
//   const db = createTableFake({ locations: [{ id: "l_1", organization_id: "o_1" }] }, { users });
//   vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
//   ...
//   expect(db.writes).toContainEqual(expect.objectContaining({ table: "location_users", op: "update" }));
//
// Supported: select (incl. { count: "exact", head: true }), eq, neq, in, is, not is null,
// lt, gt, lte, gte, ilike (literal match after unescaping), range, order/limit/or/returns (ignored), update,
// delete, insert, upsert, maybeSingle, single, and awaiting the builder.
// `failOn` makes every query on that table error.

type Row = Record<string, unknown>;
type AuthUser = { id: string; email: string | null; email_confirmed_at?: string | null; factors?: { id: string }[] };

export type TableWrite = { table: string; op: "update" | "delete" | "insert" | "upsert"; values?: unknown; matched: Row[] };

export function createTableFake(
  tables: Record<string, Row[]>,
  opts: { users?: AuthUser[]; failOn?: string } = {},
) {
  const writes: TableWrite[] = [];
  const users = new Map((opts.users ?? []).map((u) => [u.id, u]));
  let idSeq = 0;

  function from(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    let op: TableWrite["op"] | null = null;
    let values: unknown;
    let returning = false;
    let countRequested = false;
    let head = false;
    let window: [number, number] | null = null;

    const matching = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));

    const run = () => {
      if (opts.failOn === table) return { data: null, error: { message: `${table} failed` } };
      if (op === "insert" || op === "upsert") {
        // Store the rows (with a generated id if none given) and return them
        // when the caller chained .select(), like `.insert(..).select("id").single()`.
        const inserted = (Array.isArray(values) ? values : [values]).map((v) => ({
          id: `${table}_${++idSeq}`,
          ...(v as Row),
        }));
        tables[table] = [...(tables[table] ?? []), ...inserted];
        writes.push({ table, op, values, matched: [] });
        return { data: returning ? inserted : null, error: null };
      }
      const rows = matching();
      if (op === "update") {
        for (const r of rows) Object.assign(r, values);
        writes.push({ table, op, values, matched: rows });
        return { data: returning ? rows : null, error: null };
      }
      if (op === "delete") {
        tables[table] = (tables[table] ?? []).filter((r) => !rows.includes(r));
        writes.push({ table, op, matched: rows });
        return { data: returning ? rows : null, error: null };
      }
      return { data: head ? null : window ? rows.slice(window[0], window[1] + 1) : rows, count: countRequested ? rows.length : null, error: null };
    };

    const chain: Record<string, unknown> = {
      select: (_cols?: string, o?: { count?: string; head?: boolean }) => {
        returning = true;
        if (o?.count) countRequested = true;
        if (o?.head) head = true;
        return chain;
      },
      order: () => chain,
      returns: () => chain,
      limit: () => chain,
      or: () => chain,
      range: (from: number, to: number) => ((window = [from, to]), chain),
      eq: (col: string, val: unknown) => (filters.push((r) => r[col] === val), chain),
      neq: (col: string, val: unknown) => (filters.push((r) => r[col] !== val), chain),
      in: (col: string, vals: unknown[]) => (filters.push((r) => vals.includes(r[col])), chain),
      is: (col: string, val: unknown) => (filters.push((r) => (r[col] ?? null) === val), chain),
      // Only the "is not null" form.
      not: (col: string) => (filters.push((r) => (r[col] ?? null) !== null), chain),
      lt: (col: string, val: string | number) => (filters.push((r) => (r[col] as string | number) < val), chain),
      gt: (col: string, val: string | number) => (filters.push((r) => (r[col] as string | number) > val), chain),
      lte: (col: string, val: string | number) => (filters.push((r) => (r[col] as string | number) <= val), chain),
      gte: (col: string, val: string | number) => (filters.push((r) => (r[col] as string | number) >= val), chain),
      ilike: (col: string, pattern: string) => {
        const literal = pattern.replace(/\\([\\%_])/g, "$1").toLowerCase();
        filters.push((r) => String(r[col] ?? "").toLowerCase() === literal);
        return chain;
      },
      update: (v: unknown) => ((op = "update"), (values = v), (returning = false), chain),
      delete: () => ((op = "delete"), (returning = false), chain),
      insert: (v: unknown) => ((op = "insert"), (values = v), chain),
      upsert: (v: unknown) => ((op = "upsert"), (values = v), chain),
      maybeSingle: async () => {
        const r = run();
        return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error };
      },
      single: async () => {
        const r = run();
        return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error };
      },
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return chain;
  }

  const auth = {
    admin: {
      getUserById: vi.fn(async (id: string) => {
        const user = users.get(id);
        return user
          ? { data: { user }, error: null }
          : { data: { user: null }, error: { message: "User not found" } };
      }),
      listUsers: vi.fn(async () => ({ data: { users: [...users.values()] }, error: null })),
      createUser: vi.fn(async ({ email, email_confirm }: { email: string; email_confirm?: boolean }) => {
        const id = `u_new_${users.size + 1}`;
        const user = { id, email, email_confirmed_at: email_confirm ? new Date().toISOString() : null };
        users.set(id, user);
        return { data: { user }, error: null };
      }),
      updateUserById: vi.fn(async (id: string) => ({ data: { user: users.get(id) ?? null }, error: null })),
      deleteUser: vi.fn(async (id: string) => {
        users.delete(id);
        return { data: {}, error: null };
      }),
      // Like Supabase: returns the account the link is for, and the token type
      // it issued (verification_type) alongside the hashed token.
      generateLink: vi.fn(async ({ email }: { email: string }) => ({
        data: {
          user: [...users.values()].find((u) => u.email?.toLowerCase() === email.toLowerCase()) ?? null,
          properties: {
            action_link: `https://link.test/magic?for=${encodeURIComponent(email)}`,
            hashed_token: `hash:${email}`,
            verification_type: "magiclink",
          },
        },
        error: null,
      })),
      mfa: { deleteFactor: vi.fn(async () => ({ data: {}, error: null })) },
    },
  };

  // Simple versions of the functions the app writes through, without their
  // locks and room checks (supabase/tests covers those). Mock the rest in the test.
  const rpc = vi.fn(async (fn: string, args: Row = {}): Promise<{ data: unknown; error: unknown }> => {
    if (fn === "user_id_by_email") {
      return { data: [...users.values()].find((u) => u.email?.toLowerCase() === args.p_email)?.id ?? null, error: null };
    }
    if (fn === "book_slot") {
      const { data, error } = await (from("bookings") as { insert: (v: unknown) => { select: () => { single: () => Promise<{ data: Row | null; error: unknown }> } } })
        .insert(args.p_booking)
        .select()
        .single();
      return { data: data?.id ?? null, error };
    }
    if (fn === "move_booking") {
      const booking = tables.bookings?.find((b) => b.id === args.p_booking_id && b.status === "scheduled");
      if (booking) booking.scheduled_at = args.p_at;
      return { data: booking ? "moved" : "closed", error: null };
    }
    if (fn === "adjust_stock") {
      const product = tables.products?.find((p) => p.id === args.p_product_id && p.location_id === args.p_location_id);
      if (!product) return { data: [], error: null };
      const previous_qty = Number(product.stock_qty);
      product.stock_qty = Math.max(0, previous_qty + Number(args.p_delta));
      return { data: [{ previous_qty, new_qty: product.stock_qty }], error: null };
    }
    return { data: null, error: null };
  });

  return { admin: { from, auth, rpc }, writes, tables, users };
}
