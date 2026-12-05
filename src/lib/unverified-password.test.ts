import { describe, it, expect, vi, beforeEach } from "vitest";

// AI Scan alerts #60 / #65: a password set before the email was confirmed
// belongs to whoever registered the address. Every emailed-link sign-in
// settles it: the post-registration confirmation keeps it, anything else
// replaces it.

const updateUserById = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ auth: { admin: { updateUserById } } }),
}));

const { hasUnverifiedPassword, settleUnverifiedPassword } = await import("./unverified-password");

const flagged = { id: "u_1", app_metadata: { provider: "email", password_unverified: true } };

beforeEach(() => {
  updateUserById.mockReset();
  updateUserById.mockResolvedValue({ data: {}, error: null });
});

describe("hasUnverifiedPassword", () => {
  it("is true only for the server-set flag", () => {
    expect(hasUnverifiedPassword(flagged)).toBe(true);
    expect(hasUnverifiedPassword({ id: "u_2", app_metadata: { password_unverified: "true" } })).toBe(false);
    expect(hasUnverifiedPassword({ id: "u_3", app_metadata: {} })).toBe(false);
    expect(hasUnverifiedPassword({ id: "u_4" })).toBe(false);
    expect(hasUnverifiedPassword(null)).toBe(false);
  });
});

describe("settleUnverifiedPassword", () => {
  it("replaces a flagged password with a random one and clears the flag", async () => {
    expect(await settleUnverifiedPassword(flagged, { keep: false })).toBe(true);
    expect(updateUserById).toHaveBeenCalledWith("u_1", {
      password: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      app_metadata: { password_unverified: null },
    });
  });

  it("never reuses the replacement password", async () => {
    await settleUnverifiedPassword(flagged, { keep: false });
    await settleUnverifiedPassword(flagged, { keep: false });
    const [a, b] = updateUserById.mock.calls.map((c) => (c[1] as { password: string }).password);
    expect(a).not.toBe(b);
  });

  it("keeps the password for the post-registration confirmation, clearing only the flag", async () => {
    expect(await settleUnverifiedPassword(flagged, { keep: true })).toBe(true);
    expect(updateUserById).toHaveBeenCalledWith("u_1", { app_metadata: { password_unverified: null } });
  });

  it("does nothing for an account without the flag", async () => {
    expect(await settleUnverifiedPassword({ id: "u_2", app_metadata: {} }, { keep: false })).toBe(true);
    expect(await settleUnverifiedPassword(null, { keep: false })).toBe(true);
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it("reports failure so the caller drops the session", async () => {
    updateUserById.mockResolvedValue({ data: null, error: { message: "boom" } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await settleUnverifiedPassword(flagged, { keep: false })).toBe(false);
  });
});
