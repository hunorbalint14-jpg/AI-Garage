import { describe, it, expect } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import { discardBouncedSignups } from "./signup-cleanup";

function setup(rpcRows: unknown[] | { error: string }) {
  const db = createTableFake({
    organizations: [{ id: "org_1", slug: "copilot-test" }, { id: "org_2", slug: "real-garage" }],
  });
  db.users.set("user_1", { id: "user_1", email: "dead@example.com" } as never);
  db.admin.rpc.mockImplementation((async () =>
    Array.isArray(rpcRows) ? { data: rpcRows, error: null } : { data: null, error: { message: rpcRows.error } }) as never);
  return db;
}

describe("discardBouncedSignups", () => {
  it("deletes the matched sign-up's org and user and returns its slug", async () => {
    const db = setup([{ user_id: "user_1", organization_id: "org_1", slug: "copilot-test" }]);

    expect(await discardBouncedSignups(db.admin as never, ["dead@example.com"])).toEqual(["copilot-test"]);
    expect(db.admin.rpc).toHaveBeenCalledWith("abandoned_signup_for_email", { p_email: "dead@example.com" });
    expect(db.tables.organizations).toEqual([{ id: "org_2", slug: "real-garage" }]);
    expect(db.users.has("user_1")).toBe(false);
  });

  // The SQL function decides what is abandoned; no match means a real garage.
  it("touches nothing when the lookup matches no sign-up", async () => {
    const db = setup([]);
    expect(await discardBouncedSignups(db.admin as never, ["someone@example.com"])).toEqual([]);
    expect(db.tables.organizations).toHaveLength(2);
    expect(db.writes).toEqual([]);
  });

  it("never throws when the lookup fails", async () => {
    const db = setup({ error: "function missing" });
    expect(await discardBouncedSignups(db.admin as never, ["dead@example.com"])).toEqual([]);
    expect(db.writes).toEqual([]);
  });
});
