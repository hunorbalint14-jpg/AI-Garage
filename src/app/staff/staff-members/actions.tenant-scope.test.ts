import { describe, it, expect, vi, beforeEach } from "vitest";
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
const CONFIRMED = "2026-01-01T00:00:00Z";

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
        // Invited to this branch but hasn't clicked the invite yet.
        { user_id: "u_pending", location_id: "l_test", role: "mechanic" },
      ],
      platform_admins: [{ user_id: "u_operator" }],
      customers: [{ user_id: null, organization_id: OTHER_ORG, email: "known-customer@example.com" }],
      webauthn_credentials: [{ id: "pk_1", user_id: "u_multi" }],
    },
    {
      users: [
        { id: "u_test", email: "test@garage.test", email_confirmed_at: CONFIRMED },
        { id: "u_coadmin", email: "coadmin@garage.test", email_confirmed_at: CONFIRMED },
        { id: "u_staff", email: "staff@garage.test", email_confirmed_at: CONFIRMED, factors: [{ id: "f_staff" }] },
        { id: "u_multi", email: "multi@garage.test", email_confirmed_at: CONFIRMED, factors: [{ id: "f_multi" }] },
        { id: "u_foreign", email: "foreign@other.test", email_confirmed_at: CONFIRMED },
        { id: "u_operator", email: "ops@aigarage.test", email_confirmed_at: CONFIRMED },
        // An unconfirmed account, e.g. one someone registered with this email
        // and a password of their choosing (AI Scan alert #28).
        { id: "u_pending", email: "pending@example.com", email_confirmed_at: null },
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

// #7 and #28: the invite's login link goes only to the invitee's inbox, and
// nothing here marks an email confirmed on its owner's behalf.
describe("inviteStaffMember: the link only goes to the invitee, nothing is pre-confirmed", () => {
  function inviteForm(email: string) {
    const fd = new FormData();
    fd.set("email", email);
    fd.set("scope", "location");
    fd.set("locationId", "l_test");
    fd.set("role", "mechanic");
    return fd;
  }

  const confirmFlips = () =>
    db.admin.auth.admin.updateUserById.mock.calls.filter((call) => {
      const attrs = (call as unknown[])[1] as Record<string, unknown> | undefined;
      return attrs?.email_confirm === true;
    });

  it("creates a brand-new invitee UNCONFIRMED and emails them the link, never returning it", async () => {
    const res = await inviteStaffMember(inviteForm("new-hire@example.com"));
    expect(res).toEqual({ success: true, notice: expect.stringMatching(/invite emailed to new-hire@example\.com/i) });
    expect(res).not.toHaveProperty("inviteLink");
    expect(db.admin.auth.admin.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: "new-hire@example.com", email_confirm: false }),
    );
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "new-hire@example.com", text: expect.stringContaining("new-hire%40example.com") }),
    );
  });

  it("does NOT confirm an existing unconfirmed account it invites (#28)", async () => {
    const res = await inviteStaffMember(inviteForm("pending@example.com"));
    expect(res).toEqual({ success: true, notice: expect.stringMatching(/fresh link/i) });
    expect(confirmFlips()).toEqual([]);
    expect(db.users.get("u_pending")?.email_confirmed_at).toBeNull();
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "pending@example.com" }));
  });

  it("emails an existing confirmed account without creating anything", async () => {
    const res = await inviteStaffMember(inviteForm("foreign@other.test"));
    expect(res).toEqual({ success: true, notice: expect.stringMatching(/already have an AI Garage account/i) });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "foreign@other.test" }));
    expect(db.admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(confirmFlips()).toEqual([]);
  });
});

// #61: the org-role upsert used to overwrite the owner's row, so an admin
// could re-invite the owner as admin/accountant and then take over the
// account (password + MFA resets are refused only while they are owner).
describe("inviteStaffMember never changes the owner's membership (#61)", () => {
  function orgInvite(email: string, role: string) {
    const fd = new FormData();
    fd.set("email", email);
    fd.set("scope", "org");
    fd.set("role", role);
    return fd;
  }

  it("refuses an admin re-inviting the owner as accountant, before any link or write", async () => {
    asCaller("admin", "u_coadmin");
    const res = await inviteStaffMember(orgInvite("test@garage.test", "accountant"));
    expect(res).toEqual({ error: expect.stringMatching(/owns the organisation/i) });
    expect(db.tables.org_users).toContainEqual({ user_id: "u_test", organization_id: ORG, role: "owner" });
    expect(db.writes.filter((w) => w.table === "org_users" || w.table === "location_users")).toEqual([]);
    expect(db.admin.auth.admin.generateLink).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("refuses a branch-scoped invite of the owner too", async () => {
    asCaller("admin", "u_coadmin");
    const fd = orgInvite("TEST@garage.test", "mechanic");
    fd.set("scope", "location");
    fd.set("locationId", "l_test");
    expect(await inviteStaffMember(fd)).toEqual({ error: expect.stringMatching(/owns the organisation/i) });
    expect(db.writes.filter((w) => w.table === "location_users")).toEqual([]);
  });

  it("still re-invites an existing admin with a new org role", async () => {
    const res = await inviteStaffMember(orgInvite("coadmin@garage.test", "accountant"));
    expect(res).toMatchObject({ success: true });
    expect(db.writes).toContainEqual(
      expect.objectContaining({
        table: "org_users",
        op: "upsert",
        values: { organization_id: ORG, user_id: "u_coadmin", role: "accountant" },
      }),
    );
  });
});

describe("credentials on an unconfirmed account (#28)", () => {
  it("Reset login refuses, rather than handing the caller a link that would confirm it", async () => {
    expect(await resetStaffPassword("pending@example.com")).toEqual({ error: expect.stringMatching(/accepted their invite/i) });
    expect(db.admin.auth.admin.generateLink).not.toHaveBeenCalled();
    expect(db.admin.auth.admin.updateUserById).not.toHaveBeenCalled();
  });

  it("Set password refuses, so a caller-chosen password can't open it once confirmed", async () => {
    expect(await setStaffPassword("u_pending", "a-long-password")).toEqual({
      error: expect.stringMatching(/accepted their invite/i),
    });
    expect(db.admin.auth.admin.updateUserById).not.toHaveBeenCalled();
  });
});
