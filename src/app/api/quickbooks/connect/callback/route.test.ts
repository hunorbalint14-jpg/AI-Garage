import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// CodeQL alert #50: the realmId query parameter was stored and later used to
// build QuickBooks API URLs without validation.

vi.mock("@/lib/oauth-state", () => ({
  OAUTH_BINDING_COOKIE: "ai_oauth_bind",
  verifyOAuthState: vi.fn(() => ({ ok: true, orgId: "o_1", userId: "u_1" })),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/accounting/connection", () => ({ saveAccountingConnection: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/accounting/quickbooks-provider", async () => {
  const actual = await vi.importActual<typeof import("@/lib/accounting/quickbooks-provider")>(
    "@/lib/accounting/quickbooks-provider",
  );
  return { ...actual, exchangeQuickBooksCode: vi.fn(), fetchQuickBooksCompanyName: vi.fn() };
});

const { exchangeQuickBooksCode } = await import("@/lib/accounting/quickbooks-provider");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { GET } = await import("./route");

beforeEach(() => vi.clearAllMocks());

const callback = (realmId: string) =>
  new NextRequest(
    `https://ai-garage.test/api/quickbooks/connect/callback?code=c&state=s&realmId=${encodeURIComponent(realmId)}`,
  );

describe("QuickBooks OAuth callback", () => {
  it.each(["123/../../v3/company/999", "123?minorversion=1", "abc", ""])(
    "refuses realmId %j before exchanging the code",
    async (realmId) => {
      const res = await GET(callback(realmId));
      expect(res.headers.get("location")).toContain("accounting=exchange-failed");
      expect(exchangeQuickBooksCode).not.toHaveBeenCalled();
      expect(createAdminClient).not.toHaveBeenCalled();
    },
  );
});
