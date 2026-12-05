import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #60: inviting a platform admin used to mark an existing
// unconfirmed account confirmed. Whoever had registered that address (with a
// password of their choosing) then held platform-admin access. The invite now
// leaves confirmation to the emailed link, which also replaces any password
// set before confirmation (lib/unverified-password).

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/platform-admin", () => ({
  requirePlatformAdmin: vi.fn(async () => ({ id: "u_ops", email: "ops@aigarage.test" })),
}));
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
  renderBrandedEmail: vi.fn(),
  renderPlatformEmail: vi.fn(),
  paragraphsToHtml: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail } = await import("@/lib/email");
const { invitePlatformAdmin } = await import("./actions");

let db: ReturnType<typeof createTableFake>;

beforeEach(() => {
  vi.clearAllMocks();
  db = createTableFake(
    { platform_admins: [{ user_id: "u_ops" }] },
    {
      users: [
        { id: "u_ops", email: "ops@aigarage.test", email_confirmed_at: "2026-01-01T00:00:00Z" },
        // Registered by someone else with this address and their own password.
        { id: "u_pending", email: "new-ops@aigarage.test", email_confirmed_at: null },
      ],
    },
  );
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

const form = (email: string) => {
  const fd = new FormData();
  fd.set("email", email);
  return fd;
};

const confirmFlips = () =>
  db.admin.auth.admin.updateUserById.mock.calls.filter(
    (call) => ((call as unknown[])[1] as Record<string, unknown> | undefined)?.email_confirm === true,
  );

describe("invitePlatformAdmin", () => {
  it("does not confirm an existing unconfirmed account, and never returns the link", async () => {
    const res = await invitePlatformAdmin(form("new-ops@aigarage.test"));
    expect(res).toEqual({ success: true });
    expect(confirmFlips()).toEqual([]);
    expect(db.users.get("u_pending")?.email_confirmed_at).toBeNull();
    expect(db.tables.platform_admins).toContainEqual(expect.objectContaining({ user_id: "u_pending" }));
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "new-ops@aigarage.test",
        text: expect.stringContaining("/auth/handoff?token_hash="),
      }),
    );
  });

  it("creates a new invitee unconfirmed", async () => {
    await invitePlatformAdmin(form("fresh@aigarage.test"));
    expect(db.admin.auth.admin.createUser).toHaveBeenCalledWith({
      email: "fresh@aigarage.test",
      email_confirm: false,
    });
  });

  it("tells the handoff route which token type Supabase issued", async () => {
    db.admin.auth.admin.generateLink.mockResolvedValueOnce({
      data: {
        user: { id: "u_pending", email: "new-ops@aigarage.test" },
        properties: { action_link: "x", hashed_token: "h1", verification_type: "signup" },
      },
      error: null,
    } as never);
    await invitePlatformAdmin(form("new-ops@aigarage.test"));
    const text = vi.mocked(sendEmail).mock.calls[0][0].text;
    expect(text).toContain("token_hash=h1&next=%2Fadmin&type=signup");
    // An invite is not the post-registration confirmation: it never keeps a
    // pre-set password.
    expect(text).not.toContain("intent=confirm");
  });
});
