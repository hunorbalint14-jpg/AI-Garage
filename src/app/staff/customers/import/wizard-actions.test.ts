import { beforeEach, expect, it, vi } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/vehicle-owner", () => ({ claimOwnerlessVehicle: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { claimOwnerlessVehicle } = await import("@/lib/vehicle-owner");
const { commitImport } = await import("./wizard-actions");

beforeEach(() => vi.clearAllMocks());

// Issue #797: the message said nothing was saved while the first rows were.
it("a failed customer import takes out what it added, and nothing else", async () => {
  const ctx = mockStaffContext({ orgRole: "owner" });
  vi.mocked(requireStaffContext).mockResolvedValue(ctx);
  const org = ctx.organization.id;
  const db = createTableFake({
    customers: [{ id: "c_old", organization_id: org, email: "old@example.test" }],
    vehicles: [
      { id: "v_old", organization_id: org, registration: "OL11OLD", customer_id: "c_old" },
      { id: "v_ownerless", organization_id: org, registration: "NO11OWN", customer_id: null },
    ],
    import_batches: [],
  });
  // NO11OWN is already on file without an owner; BA11BAD can't be saved.
  const from = db.admin.from;
  const admin = {
    ...db.admin,
    from: (table: string) => {
      const chain = from(table) as Record<string, (v: unknown) => unknown>;
      const insert = chain.insert;
      chain.insert = (v: unknown) => {
        const reg = (v as { registration?: string }).registration;
        const code = reg === "NO11OWN" ? "23505" : reg === "BA11BAD" ? "XX000" : null;
        const failed = { select: () => ({ single: async () => ({ data: null, error: { code, message: "bad row" } }) }) };
        return code ? failed : insert(v);
      };
      return chain;
    },
  };
  vi.mocked(createAdminClient).mockReturnValue(admin as never);
  vi.mocked(claimOwnerlessVehicle).mockImplementation(async (_admin, { customerId }) => {
    db.tables.vehicles[1].customer_id = customerId;
    return "v_ownerless";
  });

  const fd = new FormData();
  fd.set("kind", "customers");
  fd.set(
    "file",
    new File(
      ["Name,Email,Phone,Registration\nOld,old@example.test,,AA11NEW\nOne,one@example.test,,NO11OWN\nTwo,two@example.test,,BA11BAD"],
      "c.csv",
      { type: "text/csv" },
    ),
  );
  expect(await commitImport(fd)).toEqual({ error: "Import failed, nothing was saved: bad row" });
  expect(db.tables.customers.map((c) => c.id)).toEqual(["c_old"]);
  expect(db.tables.vehicles.map((v) => [v.id, v.customer_id])).toEqual([["v_old", "c_old"], ["v_ownerless", null]]);
  expect(db.tables.import_batches).toEqual([]);
});
