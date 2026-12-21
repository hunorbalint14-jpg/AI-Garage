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
const { sendEmail, renderBrandedEmail } = await import("@/lib/email");
const { sendSignInLink } = await import("./sign-in-link");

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

describe("sendSignInLink", () => {
  it("sends a customer the garage's email, naming their home branch", async () => {
    await sendSignInLink("cara@example.com", { tenant, platformAdmin: false });
    expect(renderBrandedEmail).toHaveBeenCalledWith(expect.objectContaining({ brandName: "Smith Motors" }));
    expect(sentMail()).toMatchObject({ to: "cara@example.com", subject: expect.stringContaining("York") });
    expect(sentMail().text).toContain("2 Micklegate, York");
    expect(sentMail().text).toContain(
      "https://smith-motors.ai-garage.test/auth/handoff?token_hash=hash%3Acara%40example.com&next=%2Fdashboard&intent=signin",
    );
  });

  // Minting a magic link would create the account (AI Scan alert #65).
  it("never mints a magic link for an address with no account", async () => {
    db.admin.auth.admin.generateLink.mockResolvedValueOnce({
      data: { user: null, properties: null },
      error: { code: "user_not_found", message: "User not found" },
    } as never);
    await sendSignInLink("nobody@example.com", { tenant, platformAdmin: false });
    expect(db.admin.auth.admin.generateLink).toHaveBeenCalledTimes(1);
    expect(db.admin.auth.admin.generateLink).toHaveBeenCalledWith({ type: "recovery", email: "nobody@example.com" });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
