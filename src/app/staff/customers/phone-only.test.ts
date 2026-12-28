import { beforeEach, expect, it, vi } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { addCustomer, updateCustomer } = await import("./actions");
const { commitImport } = await import("./import/wizard-actions");

let db: ReturnType<typeof createTableFake>;
const form = (fields: Record<string, string | File>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};

beforeEach(() => {
  const ctx = mockStaffContext({ orgRole: "owner" });
  vi.mocked(requireStaffContext).mockResolvedValue(ctx);
  db = createTableFake({
    customers: [
      { id: "c_jo", organization_id: ctx.organization.id, full_name: "Jo", phone: "07700900001", phone_e164: "+447700900001", email: "jo@example.test", user_id: "u_1" },
    ],
    import_batches: [],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

// Issue #804
it("adds a walk-in with only a phone number", async () => {
  expect(await addCustomer(form({ fullName: "Walk In", email: "", phone: "07700 900222" }))).toHaveProperty("customerId");
  expect(db.tables.customers[1]).toMatchObject({ full_name: "Walk In", email: null, phone: "07700 900222" });
});

it("needs an email or a real phone number", async () => {
  for (const phone of ["", "none"]) {
    expect(await addCustomer(form({ fullName: "Walk In", email: "", phone }))).toEqual({ error: "Add an email address or a phone number." });
  }
});

it("doesn't add the same number twice, unless an email tells them apart", async () => {
  expect(await addCustomer(form({ fullName: "Joe", email: "", phone: "+44 7700 900001" }))).toEqual({ error: expect.stringMatching(/^Jo already has/) });
  expect(await addCustomer(form({ fullName: "Joe", email: "joe@example.test", phone: "+44 7700 900001" }))).toHaveProperty("customerId");
});

it("keeps the email of a customer who signs in with it", async () => {
  expect(await updateCustomer("c_jo", form({ fullName: "Jo", email: "", phone: "07700900001" }))).toEqual({ error: expect.stringMatching(/signs in/) });
});

it("imports rows with only a phone number, once per number", async () => {
  const csv = "Name,Email,Phone\nJo,,07700900001\nNew,,07700900333\nNew,,+447700900333\nNobody,,";
  const res = await commitImport(form({ kind: "customers", file: new File([csv], "c.csv", { type: "text/csv" }) }));
  expect(res).toMatchObject({ imported: 1, rejected: 1 });
  expect(db.tables.customers.map((c) => c.full_name)).toEqual(["Jo", "New"]);
});
