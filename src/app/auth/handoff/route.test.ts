import { describe, it, expect, vi, beforeEach } from "vitest";

const verifyOtp = vi.fn();
const signOut = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { verifyOtp, signOut } }),
}));
const updateUserById = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ auth: { admin: { updateUserById } } }),
}));

const { GET } = await import("./route");

// A password set before the email was confirmed (migration 20261205160000).
const flagged = { id: "u_1", app_metadata: { password_unverified: true } };

const call = (qs: string) => GET(new Request(`https://smith-motors.example/auth/handoff?${qs}`) as never);

beforeEach(() => {
  verifyOtp.mockReset();
  verifyOtp.mockResolvedValue({ data: { user: { id: "u_1", app_metadata: {} } }, error: null });
  signOut.mockReset();
  updateUserById.mockReset();
  updateUserById.mockResolvedValue({ data: {}, error: null });
});

describe("/auth/handoff", () => {
  it("redeems a magic-link token by default and goes to next", async () => {
    const res = await call("token_hash=t1&next=/staff/select-branch");
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "t1", type: "magiclink" });
    expect(res.headers.get("location")).toBe("https://smith-motors.example/staff/select-branch");
  });

  it("redeems a signup confirmation token when asked", async () => {
    await call("token_hash=t2&next=/dashboard&type=signup");
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "t2", type: "signup" });
  });

  it("ignores token types it doesn't mint", async () => {
    await call("token_hash=t3&next=/dashboard&type=recovery");
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "t3", type: "magiclink" });
  });

  it("sends a failed customer confirmation to the customer sign-in, staff to the staff sign-in", async () => {
    verifyOtp.mockResolvedValue({ error: { message: "Token has expired" } });
    const customer = await call("token_hash=t4&next=/dashboard");
    expect(customer.headers.get("location")).toMatch(/^https:\/\/smith-motors\.example\/login\?error=handoff-failed/);
    const staff = await call("token_hash=t5&next=/staff");
    expect(staff.headers.get("location")).toMatch(/^https:\/\/smith-motors\.example\/staff\/login\?error=handoff-failed/);
  });

  // AI Scan alerts #60 / #65: whoever registered an address set its password.
  // Redeeming an emailed link proves the inbox, not that password.
  describe("a password set before the email was confirmed", () => {
    it("is replaced by an ordinary sign-in link, and the flag cleared", async () => {
      verifyOtp.mockResolvedValue({ data: { user: flagged }, error: null });
      const res = await call("token_hash=t7&next=/admin");
      expect(updateUserById).toHaveBeenCalledWith("u_1", {
        password: expect.stringMatching(/^[A-Za-z0-9_-]{40,}$/),
        app_metadata: { password_unverified: null },
      });
      expect(res.headers.get("location")).toBe("https://smith-motors.example/admin");
    });

    it("is kept by the confirmation link sent straight after registering", async () => {
      verifyOtp.mockResolvedValue({ data: { user: flagged }, error: null });
      await call("token_hash=t8&next=/dashboard&type=signup&intent=confirm");
      expect(updateUserById).toHaveBeenCalledWith("u_1", { app_metadata: { password_unverified: null } });
    });

    it("signs the session back out if it can't be settled", async () => {
      verifyOtp.mockResolvedValue({ data: { user: flagged }, error: null });
      updateUserById.mockResolvedValue({ data: null, error: { message: "boom" } });
      const res = await call("token_hash=t9&next=/staff");
      expect(signOut).toHaveBeenCalled();
      expect(res.headers.get("location")).toBe("https://smith-motors.example/staff/login?error=handoff-failed");
    });

    it("leaves accounts without the flag alone", async () => {
      await call("token_hash=t10&next=/staff");
      expect(updateUserById).not.toHaveBeenCalled();
    });
  });

  it("refuses an off-site next", async () => {
    const res = await call("token_hash=t6&next=//evil.example/x");
    expect(res.headers.get("location")).toBe("https://smith-motors.example/staff");
  });
});
