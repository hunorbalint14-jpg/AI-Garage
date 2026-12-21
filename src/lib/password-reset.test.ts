import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import type { TenantContext } from "@/lib/tenant-data";

vi.stubEnv("ROOT_DOMAIN", "ai-garage.test");
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(async () => ({ success: true, messageId: "m_1" })),
  renderBrandedEmail: vi.fn(() => "<html>branded</html>"),
  renderPlatformEmail: vi.fn(() => "<html>platform</html>"),
  paragraphsToHtml: vi.fn((t: string) => `<p>${t}</p>`),
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail, renderBrandedEmail, renderPlatformEmail } = await import("@/lib/email");
const { sendPasswordReset } = await import("./password-reset");

const tenant = {
  organization: { id: "o_smith", slug: "smith-motors", name: "Smith Motors", primary_color: null, logo_url: null },
  locations: [],
  location: { id: "l_smith", slug: "smith-motors", name: "Leeds" },
} as unknown as TenantContext;

let db: ReturnType<typeof createTableFake>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  db = createTableFake(
    {
      locations: [{ id: "l_york", organization_id: "o_smith", name: "York", address: "2 Micklegate, York" }],
      customers: [
        { organization_id: "o_smith", user_id: "u_cust", full_name: "Cara Customer", preferred_location_id: "l_york" },
      ],
    },
    {
      users: [
        { id: "u_owner", email: "owner@smith.example" },
        { id: "u_cust", email: "cara@example.com" },
      ],
    },
  );
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

const sentMail = () => vi.mocked(sendEmail).mock.calls[0][0];

describe("sendPasswordReset", () => {
  it("sends staff the AI Garage email with a link on their garage's subdomain", async () => {
    await sendPasswordReset("owner@smith.example", { tenant, platformAdmin: false });
    expect(db.admin.auth.admin.generateLink).toHaveBeenCalledWith({ type: "recovery", email: "owner@smith.example" });
    expect(renderPlatformEmail).toHaveBeenCalled();
    expect(sentMail()).toMatchObject({ to: "owner@smith.example", subject: "Reset your AI Garage password" });
    expect(sentMail().text).toContain(
      "https://smith-motors.ai-garage.test/auth/handoff?token_hash=hash%3Aowner%40smith.example&next=%2Freset-password&type=recovery",
    );
  });

  it("sends a customer the garage's email, naming their home branch", async () => {
    await sendPasswordReset("cara@example.com", { tenant, platformAdmin: false });
    expect(renderBrandedEmail).toHaveBeenCalledWith(expect.objectContaining({ brandName: "Smith Motors" }));
    expect(sentMail().subject).toContain("York");
    expect(sentMail().text).toContain("Hi Cara,");
    expect(sentMail().text).toContain("2 Micklegate, York");
  });

  it("links to the root or admin host when requested there", async () => {
    await sendPasswordReset("owner@smith.example", { tenant: null, platformAdmin: false });
    expect(sentMail().text).toContain("https://ai-garage.test/auth/handoff?token_hash=");
    vi.mocked(sendEmail).mockClear();
    await sendPasswordReset("owner@smith.example", { tenant: null, platformAdmin: true });
    expect(sentMail().text).toContain("https://admin.ai-garage.test/auth/handoff?token_hash=");
  });

  it("sends nothing, and logs no error, for an address with no account", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    db.admin.auth.admin.generateLink.mockResolvedValueOnce({
      data: { user: null, properties: null },
      error: { code: "user_not_found", message: "User not found" },
    } as never);
    await sendPasswordReset("nobody@example.com", { tenant, platformAdmin: false });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(errorLog).not.toHaveBeenCalled();
  });

  it("logs a send that fails", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(sendEmail).mockResolvedValueOnce({ success: false, error: "boom" });
    await sendPasswordReset("owner@smith.example", { tenant, platformAdmin: false });
    expect(errorLog).toHaveBeenCalledWith("[password-reset] email failed", { userId: "u_owner", error: "boom" });
  });
});
