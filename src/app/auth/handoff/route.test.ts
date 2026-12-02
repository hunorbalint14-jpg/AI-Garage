import { describe, it, expect, vi, beforeEach } from "vitest";

const verifyOtp = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { verifyOtp } }),
}));

const { GET } = await import("./route");

const call = (qs: string) => GET(new Request(`https://smith-motors.example/auth/handoff?${qs}`) as never);

beforeEach(() => {
  verifyOtp.mockReset();
  verifyOtp.mockResolvedValue({ error: null });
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

  it("refuses an off-site next", async () => {
    const res = await call("token_hash=t6&next=//evil.example/x");
    expect(res.headers.get("location")).toBe("https://smith-motors.example/staff");
  });
});
