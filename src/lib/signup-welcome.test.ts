import { describe, it, expect, vi, beforeEach } from "vitest";

// email.ts pulls in Resend + env, so mock it; email-layout.ts is pure and used
// for real (it builds the body HTML the welcome assembles).
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(async () => ({ success: true, messageId: "m_1" })),
  tenantBookingUrl: vi.fn((_slug: string, path: string) => `https://smith.example${path}`),
  renderPlatformEmail: vi.fn(() => "<html>welcome</html>"),
  paragraphsToHtml: vi.fn((t: string) => `<p>${t}</p>`),
}));

const { sendEmail } = await import("@/lib/email");
const { sendOrgWelcomeEmail } = await import("./signup-welcome");

const input = {
  ownerName: "Sam Smith",
  email: "owner@smith.example",
  orgName: "Smith Motors",
  slug: "smith-motors",
  confirmUrl: "https://smith-motors.example/auth/handoff?token_hash=tok&next=%2Fstaff%2Fselect-branch",
};

beforeEach(() => vi.clearAllMocks());

describe("sendOrgWelcomeEmail", () => {
  it("emails the owner a welcome with the garage-scoped links", async () => {
    await sendOrgWelcomeEmail(input);

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const arg = vi.mocked(sendEmail).mock.calls[0][0];
    expect(arg).toMatchObject({ to: "owner@smith.example", html: "<html>welcome</html>" });
    expect(arg.subject).toContain("Smith Motors");
    // The owner can't sign in until they confirm, so the confirm link leads.
    expect(arg.text).toContain(`Confirm email & sign in: ${input.confirmUrl}`);
    expect(arg.text.indexOf(input.confirmUrl)).toBeLessThan(arg.text.indexOf("/staff/login"));
    // Sign-in deep-link for later, pre-filled with the owner's (url-encoded) email.
    expect(arg.text).toContain("https://smith.example/staff/login?email=owner%40smith.example");
    // Getting-started steps + booking page + the plans link.
    expect(arg.text).toContain("https://smith.example/staff/onboarding");
    expect(arg.text).toContain("https://smith.example/book");
    expect(arg.text).toContain("https://smith.example/staff/settings/billing");
    // Real prices + the real Growth location cap (#448) — derived from TIERS,
    // so a pricing change shows up here before it can reach a customer stale.
    expect(arg.text).toContain("Pro — £49/mo · up to 3 branches");
    expect(arg.text).toContain("Growth — £149/mo · up to 7 branches");
    expect(arg.text).not.toMatch(/unlimited/i);
  });

  it("reports (does not throw) when delivery fails", async () => {
    vi.mocked(sendEmail).mockResolvedValueOnce({ success: false, error: "Resend rejected" });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(sendOrgWelcomeEmail(input)).resolves.toEqual({ ok: false, error: "Resend rejected", suppressed: undefined });

    expect(errSpy).toHaveBeenCalledWith(
      "[welcome] org: sendEmail failed",
      expect.objectContaining({ slug: "smith-motors", error: "Resend rejected" }),
    );
    errSpy.mockRestore();
  });
});
