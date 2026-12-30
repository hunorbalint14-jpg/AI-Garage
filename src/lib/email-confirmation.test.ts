import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
// email.ts pulls in Resend; keep the render calls inspectable.
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(async () => ({ success: true, messageId: "m_1" })),
  renderBrandedEmail: vi.fn(() => "<html>branded</html>"),
  renderPlatformEmail: vi.fn(() => "<html>platform</html>"),
  paragraphsToHtml: vi.fn((t: string) => `<p>${t}</p>`),
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail, renderBrandedEmail } = await import("@/lib/email");
const {
  isEmailNotConfirmed,
  mintEmailLinkToken,
  resendStaffConfirmation,
  resendCustomerConfirmation,
  sendCustomerConfirmationEmail,
} = await import("./email-confirmation");

let db: ReturnType<typeof createTableFake>;

beforeEach(() => {
  vi.clearAllMocks();
  db = createTableFake(
    {
      org_users: [{ user_id: "u_owner", organization_id: "o_smith", organization: { slug: "smith-motors" } }],
      locations: [
        {
          id: "l_smith",
          organization_id: "o_smith",
          slug: "smith-motors-leeds",
          created_at: "2026-01-01",
          name: "Leeds",
          address: "1 Kirkstall Road, Leeds",
        },
      ],
      organizations: [
        { id: "o_smith", name: "Smith Motors", slug: "smith-motors", primary_color: null, logo_url: null },
        { id: "o_other", name: "Other Garage", slug: "other-garage", primary_color: null, logo_url: null },
      ],
      customers: [
        { organization_id: "o_smith", user_id: "u_cust", full_name: "Cara Customer", preferred_location_id: "l_smith" },
      ],
      location_users: [],
    },
    {
      users: [
        { id: "u_owner", email: "owner@smith.example", email_confirmed_at: null },
        { id: "u_loner", email: "loner@example.com", email_confirmed_at: null },
        { id: "u_cust", email: "cara@example.com", email_confirmed_at: null },
      ],
    },
  );
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

describe("mintEmailLinkToken", () => {
  it("returns the account and the token type Supabase issued", async () => {
    expect(await mintEmailLinkToken("owner@smith.example")).toEqual({
      userId: "u_owner",
      tokenHash: "hash:owner@smith.example",
      type: "magiclink",
    });
  });

  it("passes through a signup confirmation token type", async () => {
    db.admin.auth.admin.generateLink.mockResolvedValueOnce({
      data: {
        user: { id: "u_owner", email: "owner@smith.example" },
        properties: { action_link: "x", hashed_token: "h", verification_type: "signup" },
      },
      error: null,
    } as never);
    expect((await mintEmailLinkToken("owner@smith.example"))?.type).toBe("signup");
  });

  it("returns null when no account or token comes back", async () => {
    expect(await mintEmailLinkToken("nobody@example.com")).toBeNull();
    db.admin.auth.admin.generateLink.mockResolvedValueOnce({ data: null, error: { message: "boom" } } as never);
    expect(await mintEmailLinkToken("owner@smith.example")).toBeNull();
  });
});

describe("isEmailNotConfirmed", () => {
  it("recognises Supabase's unconfirmed-email sign-in error by code or message", () => {
    expect(isEmailNotConfirmed({ code: "email_not_confirmed", message: "x" })).toBe(true);
    expect(isEmailNotConfirmed({ message: "Email not confirmed" })).toBe(true);
    expect(isEmailNotConfirmed({ code: "invalid_credentials", message: "Invalid login credentials" })).toBe(false);
    expect(isEmailNotConfirmed(null)).toBe(false);
  });
});

describe("resendStaffConfirmation", () => {
  it("emails a fresh handoff link to the account's own address on its garage subdomain", async () => {
    expect(await resendStaffConfirmation("owner@smith.example")).toBe(true);
    const arg = vi.mocked(sendEmail).mock.calls[0][0];
    expect(arg.to).toBe("owner@smith.example");
    expect(arg.text).toContain("smith-motors.");
    expect(arg.text).toContain("/auth/handoff?token_hash=hash%3Aowner%40smith.example");
    // A confirmation link: the only kind that keeps the registration password (#65).
    expect(arg.text).toContain("&intent=confirm");
  });

  it("sends nothing for an account with no garage", async () => {
    expect(await resendStaffConfirmation("loner@example.com")).toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("resendCustomerConfirmation", () => {
  it("emails the customer a confirmation link (keeps their password) on their garage, naming the branch", async () => {
    expect(await resendCustomerConfirmation("cara@example.com", "o_smith")).toBe(true);
    const arg = vi.mocked(sendEmail).mock.calls[0][0];
    expect(arg.to).toBe("cara@example.com");
    expect(arg.text).toContain("smith-motors.");
    expect(arg.text).toContain("next=%2Fdashboard");
    expect(arg.text).toContain("&intent=confirm");
    expect(arg.text).toContain("1 Kirkstall Road, Leeds");
  });

  it("sends nothing when the account isn't a customer of this garage", async () => {
    expect(await resendCustomerConfirmation("cara@example.com", "o_other")).toBe(false);
    expect(await resendCustomerConfirmation("loner@example.com", "o_smith")).toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("sendCustomerConfirmationEmail", () => {
  it("names the garage and branch, and leads with the confirm link", async () => {
    const ok = await sendCustomerConfirmationEmail({
      to: "jo@example.com",
      fullName: "Jo Bloggs",
      organizationId: "o_smith",
      locationId: "loc-1",
      garage: { orgName: "Smith Motors", locationName: "Camden", address: "12 High St\nNW1 0AB" },
      primaryColor: "#123456",
      logoUrl: null,
      confirmUrl: "https://smith-motors.example/auth/handoff?token_hash=t&next=%2Fdashboard",
    });
    expect(ok).toBe(true);
    const arg = vi.mocked(sendEmail).mock.calls[0][0];
    expect(arg.subject).toBe("Confirm your email for Smith Motors — Camden");
    expect(arg.text).toContain("Hi Jo,");
    expect(arg.text).toContain("Confirm email & sign in: https://smith-motors.example/auth/handoff");
    expect(arg.text).toContain("12 High St");
    expect(renderBrandedEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        brandName: "Smith Motors",
        cta: { url: expect.stringContaining("/auth/handoff"), label: "Confirm email & sign in" },
        footerNote: "Smith Motors — Camden\n12 High St\nNW1 0AB",
      }),
    );
  });
});
