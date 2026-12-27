import { describe, it, expect, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-tenant-slug": "acme" }) }));
vi.mock("@/lib/redis", () => ({ cacheGet: async () => null, cacheSet: async () => {}, cacheDel: async () => {} }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { resolvePortalForUser } = await import("./tenant-data");

describe("resolvePortalForUser", () => {
  // Issue #749: only one branch was checked, so staff elsewhere got the customer portal.
  it("counts staff at any of the garage's branches, and nobody else's", async () => {
    const branch = (id: string) => ({ id, slug: id, name: id });
    const db = createTableFake({
      organizations: [{ id: "o_1", slug: "acme", name: "Acme", primary_location_id: "north", locations: [branch("north"), branch("south")] }],
      org_users: [{ id: "m_0", user_id: "owner", organization_id: "o_1" }],
      location_users: [
        { id: "m_1", user_id: "northerner", location_id: "north" },
        { id: "m_2", user_id: "southerner", location_id: "south" },
        { id: "m_3", user_id: "both", location_id: "north" },
        { id: "m_4", user_id: "both", location_id: "south" },
        { id: "m_5", user_id: "rival", location_id: "elsewhere" },
      ],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    const portals = Object.fromEntries(
      await Promise.all(
        ["owner", "northerner", "southerner", "both", "rival"].map(async (u) => [u, (await resolvePortalForUser(u)).portal]),
      ),
    );
    expect(portals).toEqual({ owner: "staff", northerner: "staff", southerner: "staff", both: "staff", rival: "customer" });
  });
});
