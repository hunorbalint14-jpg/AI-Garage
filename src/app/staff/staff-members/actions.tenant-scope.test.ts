import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// Tenant scoping for the Team page actions (AI Scan alerts #5, #6, #7).
//
// mockStaffContext's caller is u_test, owner of org o_test, active at l_test.
// world() puts staff in this org, in another org, in both, and a platform
// operator, so each action is checked against a real membership graph rather
// than a canned row.

vi.mock("@/lib/staff-context", () => ({
  requireStaffContext: vi.fn(),
  invalidateStaffMembershipCache: vi.fn(),
  invalidateStaffMembershipCacheForOrg: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { logAudit } = await import("@/lib/audit");
const { sendEmail } = await import("@/lib/email");
const {
  inviteStaffMember,
  resetStaffPassword,
  setStaffPassword,
  resetStaffMfa,
  updateStaffPermissions,
  updateStaffRole,
  updateStaffMotFlags,
  updateStaffEvQual,
  removeStaffMember,
} = await import("./actions");

const ORG = "o_test";
const OTHER_ORG = "o_other";

function world() {
  return createTableFake(
    {
      organizations: [
        { id: ORG, name: "Test Garage" },
        { id: OTHER_ORG, name: "Other Garage" },
      ],
      locations: [
        { id: "l_test", organization_id: ORG, slug: "test-garage" },
        { id: "l_other", organization_id: OTHER_ORG, slug: "other-garage" },
      ],
      org_users: [
        { user_id: "u_test", organization_id: ORG, role: "owner" },
        { user_id: "u_coadmin", organization_id: ORG, role: "admin" },
      ],
      location_users: [
        { user_id: "u_staff", location_id: "l_test", role: "mechanic" },
        { user_id: "u_multi", location_id: "l_test", role: "mechanic" },
        { user_id: "u_multi", location_id: "l_other", role: "mechanic" },
        { user_id: "u_foreign", location_id: "l_other", role: "mechanic" },
        { user_id: "u_operator", location_id: "l_test", role: "mechanic" },
      ],
      platform_admins: [{ user_id: "u_operator" }],
      customers: [{ user_id: null, organization_id: OTHER_ORG, email: "known-customer@example.com" }],
      webauthn_credentials: [{ id: "pk_1", user_id: "u_multi" }],
    },
    {
      users: [
        { id: "u_test", email: "test@garage.test" },
        { id: "u_coadmin", email: "coadmin@garage.test" },
        { id: "u_staff", email: "staff@garage.test", factors: [{ id: "f_staff" }] },
        { id: "u_multi", email: "multi@garage.test", factors: [{ id: "f_multi" }] },
        { id: "u_foreign", email: "foreign@other.test" },
        { id: "u_operator", email: "ops@aigarage.test" },
      ],
    },
  );
}

let db: ReturnType<typeof world>;

function asCaller(orgRole: "owner" | "admin" = "owner", userId = "u_test") {
  vi.mocked(requireStaffContext).mockResolvedValue(
    mockStaffContext({ orgRole, user: { id: userId, email: `${userId}@garage.test`, fullName: null } }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  db = world();
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  asCaller();
});

const deniedAudit = () => expect.objectContaining({ action: "staff.account_control_denied" });

describe("setStaffPassword / resetStaffMfa (#5): account control is org-confined", () => {
  it("sets the password of in-org staff", async () => {
    expect(await setStaffPassword("u_staff", "a-long-password")).toEqual({ success: true });
    expect(db.admin.auth.admin.updateUserById).toHaveBeenCalledWith("u_staff", { password: "a-long-password" });
  });

  it.each([
    ["staff of another garage", "u_foreign", /isn't a member/i],
    ["a member who also works at another garage", "u_multi", /another garage/i],
    ["a platform operator", "u_operator", /platform administrator/i],
  ])("refuses to set the password of %s", async (_label, userId, reason) => {
    expect(await setStaffPassword(userId, "a-long-password")).toEqual({ error: expect.stringMatching(reason) });
    expect(db.admin.auth.admin.updateUserById).not.toHaveBeenCalled();
    expect(logAudit).toHaveBeenCalledWith(deniedAudit());
  });

  it("stops an admin changing the owner's password", async () => {
    asCaller("admin", "u_coadmin");
    // The owner is org-level in this org, so membership passes; the rank rule doesn't.
    expect(await setStaffPassword("u_test", "a-long-password")).toEqual({
      error: expect.stringMatching(/owner's account/i),
    });
    expect(db.admin.auth.admin.updateUserById).not.toHaveBeenCalled();
  });

  it("resets MFA for in-org staff", async () => {
    expect(await resetStaffMfa("u_staff")).toEqual({ success: true });
    expect(db.admin.auth.admin.mfa.deleteFactor).toHaveBeenCalledWith({ userId: "u_staff", id: "f_staff" });
  });

  it("refuses to strip MFA from a member who also works at another garage", async () => {
    expect(await resetStaffMfa("u_multi")).toEqual({ error: expect.stringMatching(/another garage/i) });
    expect(db.admin.auth.admin.mfa.deleteFactor).not.toHaveBeenCalled();
    expect(db.tables.webauthn_credentials).toHaveLength(1);
  });
});

describe("resetStaffPassword: the returned login link is org-confined", () => {
  it("returns a link for in-org staff, minted for their own email", async () => {
    const res = await resetStaffPassword("STAFF@garage.test");
    expect(res).toEqual({ success: true, link: expect.stringContaining("staff%40garage.test") });
    expect(db.admin.auth.admin.generateLink).toHaveBeenCalledWith(
      expect.objectContaining({ email: "staff@garage.test" }),
    );
  });

  it("refuses a member whose account also reaches another garage", async () => {
    expect(await resetStaffPassword("multi@garage.test")).toEqual({
      error: expect.stringMatching(/another garage/i),
    });
    expect(db.admin.auth.admin.generateLink).not.toHaveBeenCalled();
  });
});

describe("branch-scoped staff updates (#6): the branch must belong to the caller's org", () => {
  it.each([
    ["updateStaffPermissions", () => updateStaffPermissions("u_foreign", "l_other", {} as never)],
    ["updateStaffRole", () => updateStaffRole("u_foreign", "l_other", "apprentice")],
    ["updateStaffMotFlags", () => updateStaffMotFlags("u_foreign", "l_other", true, true)],
    ["updateStaffEvQual", () => updateStaffEvQual("u_foreign", "l_other", 3, null, null)],
    ["removeStaffMember", () => removeStaffMember("u_foreign", "l_other")],
  ])("%s refuses another org's branch and writes nothing", async (_name, run) => {
    expect(await run()).toEqual({ error: "Location not found." });
    expect(db.writes).toEqual([]);
    expect(db.tables.location_users).toContainEqual(
      expect.objectContaining({ user_id: "u_foreign", location_id: "l_other", role: "mechanic" }),
    );
  });

  it("updates a member of the caller's own branch", async () => {
    expect(await updateStaffRole("u_staff", "l_test", "apprentice")).toEqual({ success: true });
    expect(db.tables.location_users).toContainEqual(
      expect.objectContaining({ user_id: "u_staff", location_id: "l_test", role: "apprentice" }),
    );
  });

  it("reports an update that matched nobody instead of claiming success", async () => {
    expect(await updateStaffMotFlags("u_foreign", "l_test", true, false)).toEqual({
      error: expect.stringMatching(/isn't a member of this branch/i),
    });
  });
});

describe("inviteStaffMember (#7): the login link only goes to the invitee", () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;
  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
  });

  function inviteForm(email: string) {
    const fd = new FormData();
    fd.set("email", email);
    fd.set("scope", "location");
    fd.set("locationId", "l_test");
    fd.set("role", "mechanic");
    return fd;
  }

  it("shows the backup link for a brand-new account whose email reaches nothing else", async () => {
    const res = await inviteStaffMember(inviteForm("new-hire@example.com"));
    expect(res).toEqual({
      success: true,
      inviteLink: expect.stringContaining("new-hire%40example.com"),
      notice: null,
    });
  });

  it("never returns a login link for an existing account, but still emails the invitee", async () => {
    const res = await inviteStaffMember(inviteForm("foreign@other.test"));
    expect(res).toEqual({
      success: true,
      inviteLink: null,
      notice: expect.stringMatching(/already have an AI Garage account/i),
    });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "foreign@other.test" }));
    expect(db.admin.auth.admin.createUser).not.toHaveBeenCalled();
  });

  it("withholds the link when a new account's email is already a customer at another garage", async () => {
    const res = await inviteStaffMember(inviteForm("known-customer@example.com"));
    expect(res).toEqual({ success: true, inviteLink: null, notice: expect.stringMatching(/invite emailed/i) });
  });

  it("withholds the link when the email is on the platform-admin allowlist", async () => {
    process.env.PLATFORM_ADMIN_EMAILS = "future-ops@aigarage.test";
    const res = await inviteStaffMember(inviteForm("future-ops@aigarage.test"));
    expect(res).toEqual({ success: true, inviteLink: null, notice: expect.stringMatching(/invite emailed/i) });
  });
});
