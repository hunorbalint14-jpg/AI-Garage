import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createSupabaseMock } from "@/test/helpers/supabase-mock";

// Every path that deletes a job or erases a customer must remove their PDFs
// first, and must stop if that fails. Afterwards nothing records where the
// files are, so they would stay in storage for good.

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/job-documents", () => ({ removeJobDocuments: vi.fn() }));
vi.mock("@/lib/receptionist/erasure", () => ({ removeReceptionistChats: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { removeJobDocuments } = await import("@/lib/job-documents");
const { removeReceptionistChats } = await import("@/lib/receptionist/erasure");
const { deleteJob } = await import("@/app/staff/jobs/actions");
const { deleteCustomer } = await import("@/app/staff/customers/actions");
const { anonymizeCustomer, deleteCustomerHard } = await import("@/app/staff/customers/[id]/gdpr-actions");
const { wipeDemoData } = await import("@/lib/demo-sandbox");

const ROW = { id: "x", location_id: "l_test", organization_id: "o_test", status: "open", email: "a@b.test" };
let admin: ReturnType<typeof createSupabaseMock>;

beforeEach(() => {
  vi.clearAllMocks();
  admin = createSupabaseMock({ data: ROW });
  admin._chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: [{ id: "l_test" }], error: null, count: 0 }).then(resolve);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createAdminClient).mockReturnValue(admin as any);
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
  vi.mocked(removeReceptionistChats).mockResolvedValue({ removed: 0 });
});

describe.each([
  ["deleteJob", () => deleteJob("x"), { jobId: "x" }, "delete"],
  ["deleteCustomer", () => deleteCustomer("x"), { customerId: "x" }, "delete"],
  ["deleteCustomerHard", () => deleteCustomerHard("x", "asked"), { customerId: "x" }, "delete"],
  ["anonymizeCustomer", () => anonymizeCustomer("x", "asked"), { customerId: "x" }, "update"],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ["wipeDemoData", () => wipeDemoData(admin as any, "o_test"), { demoLocationIds: ["l_test"] }, "delete"],
] as const)("%s", (_name, run, scope, write) => {
  it("removes the PDFs before touching the record", async () => {
    vi.mocked(removeJobDocuments).mockImplementation(async () => {
      expect(admin._chain[write]).not.toHaveBeenCalled();
      return { removed: 1 };
    });
    await run();
    expect(removeJobDocuments).toHaveBeenCalledWith(admin, scope);
    expect(admin._chain[write]).toHaveBeenCalled();
  });

  it("stops if the PDFs can't be removed", async () => {
    vi.mocked(removeJobDocuments).mockResolvedValue({ error: "storage down" });
    expect(await run()).toHaveProperty("error");
    expect(admin._chain[write]).not.toHaveBeenCalled();
  });
});

it("deleteCustomer never touches documents of a customer outside the organisation", async () => {
  admin._terminal.mockResolvedValue({ data: null, error: null });
  expect(await deleteCustomer("x")).toEqual({ error: "Customer not found." });
  expect(removeJobDocuments).not.toHaveBeenCalled();
});

it.each([
  ["deleteCustomer", () => deleteCustomer("x"), "delete"],
  ["deleteCustomerHard", () => deleteCustomerHard("x", "asked"), "delete"],
  ["anonymizeCustomer", () => anonymizeCustomer("x", "asked"), "update"],
] as const)("%s stops if the receptionist chats can't be removed", async (_name, run, write) => {
  vi.mocked(removeJobDocuments).mockResolvedValue({ removed: 0 });
  vi.mocked(removeReceptionistChats).mockResolvedValue({ error: "db down" });
  expect(await run()).toHaveProperty("error");
  expect(removeReceptionistChats).toHaveBeenCalledWith(admin, ROW);
  expect(admin._chain[write]).not.toHaveBeenCalled();
});

// Invoices must be kept for tax, with the customer they were for.
describe.each([
  ["deleteCustomer", () => deleteCustomer("x")],
  ["deleteCustomerHard", () => deleteCustomerHard("x", "asked")],
] as const)("%s keeps a customer", (_name, run) => {
  it.each([
    ["who has invoices", { count: 1, error: null }, /has invoices/],
    ["whose invoices can't be checked", { count: null, error: { message: "db down" } }, /Could not check/],
  ])("%s", async (_case, invoices, message) => {
    admin._chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: null, ...invoices }).then(resolve);
    expect(await run()).toEqual({ error: expect.stringMatching(message) });
    expect(removeJobDocuments).not.toHaveBeenCalled();
    expect(admin._chain.delete).not.toHaveBeenCalled();
  });
});
