import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { mockStaffContext, mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alerts #67 / #68: the accounting OAuth "begin" routes (QuickBooks,
// Xero, Sage) and the Stripe Connect refresh / return routes checked only the
// Supabase user plus an org_users row. They skipped the passkey step-up every
// staff action gets, and took the organisation from whichever org_users row
// came back first rather than this tenant.

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/oauth-state", () => ({
  signOAuthState: vi.fn(() => ({ state: "signed-state", nonce: "nonce" })),
  oauthBindingCookie: vi.fn(() => ({ name: "ai_oauth_bind", value: "nonce" })),
  rootCookieDomain: vi.fn(() => undefined),
}));
vi.mock("@/lib/accounting/quickbooks-provider", () => ({
  quickBooksAuthUrl: (state: string) => `https://appcenter.intuit.test/connect?state=${state}`,
}));
vi.mock("@/lib/accounting/sage-provider", () => ({
  sageAuthUrl: (state: string) => `https://www.sageone.test/oauth2/auth?state=${state}`,
}));
vi.mock("@/lib/accounting/xero-provider", () => ({
  makeXeroClient: (state: string) => ({ buildConsentUrl: async () => `https://login.xero.test/connect?state=${state}` }),
}));
vi.mock("@/lib/stripe", async () => {
  const actual = await vi.importActual<typeof import("@/lib/stripe")>("@/lib/stripe");
  return {
    connectOnboardingUrls: actual.connectOnboardingUrls,
    tenantOrigin: actual.tenantOrigin,
    stripe: {
      accountLinks: { create: vi.fn(async () => ({ url: "https://connect.stripe.test/setup/abc" })) },
      accounts: {
        retrieve: vi.fn(async () => ({ id: "acct_1", charges_enabled: true, payouts_enabled: true, details_submitted: true })),
      },
    },
  };
});

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { signOAuthState } = await import("@/lib/oauth-state");
const { stripe, connectOnboardingUrls } = await import("@/lib/stripe");
const { requireOrgAdminForRoute } = await import("./org-admin-route");
const { GET: qboBegin } = await import("@/app/api/quickbooks/connect/begin/route");
const { GET: xeroBegin } = await import("@/app/api/xero/connect/begin/route");
const { GET: sageBegin } = await import("@/app/api/sage/connect/begin/route");
const { GET: stripeRefresh } = await import("@/app/api/stripe/connect/refresh/route");
const { GET: stripeReturn } = await import("@/app/api/stripe/connect/return/route");

const req = (path: string) => new NextRequest(`http://test-garage.localtest.me:3000${path}`);
// Like the real thing for an owner who still owes a step-up: only the
// pre-step-up opt-out gets a context.
const mfaPending = async (opts?: { allowMfaPending?: boolean }) => {
  if (opts?.allowMfaPending) return mockStaffContext();
  throw new Error("REDIRECT:/staff/mfa");
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("requireOrgAdminForRoute", () => {
  it.each(["owner", "admin"] as const)("returns the context for an org %s", async (orgRole) => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole }));
    expect((await requireOrgAdminForRoute())?.orgRole).toBe(orgRole);
    // The default call: no MFA opt-out.
    expect(requireStaffContext).toHaveBeenCalledWith();
  });

  it("refuses an accountant, branch staff and a platform operator", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "accountant" }));
    expect(await requireOrgAdminForRoute()).toBeNull();
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ stripe_connect: true, org_settings: true }));
    expect(await requireOrgAdminForRoute()).toBeNull();
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner", platformAccess: true }));
    expect(await requireOrgAdminForRoute()).toBeNull();
  });

  it("passes on requireStaffContext's redirect when a step-up is owed", async () => {
    vi.mocked(requireStaffContext).mockImplementation(mfaPending);
    await expect(requireOrgAdminForRoute()).rejects.toThrow("REDIRECT:/staff/mfa");
  });
});

describe.each([
  ["QuickBooks", qboBegin, "/api/quickbooks/connect/begin", "https://appcenter.intuit.test/"],
  ["Xero", xeroBegin, "/api/xero/connect/begin", "https://login.xero.test/"],
  ["Sage", sageBegin, "/api/sage/connect/begin", "https://www.sageone.test/"],
])("%s connect/begin (alert 67)", (_name, begin, path, provider) => {
  it("sends an owner who still owes a step-up to /staff/mfa, not the provider", async () => {
    vi.mocked(requireStaffContext).mockImplementation(mfaPending);
    await expect(begin(req(path))).rejects.toThrow("REDIRECT:/staff/mfa");
    expect(signOAuthState).not.toHaveBeenCalled();
  });

  it("refuses branch staff", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ org_settings: true }));
    const res = await begin(req(path));
    expect(res.headers.get("location")).toContain("/staff/settings?accounting=forbidden");
    expect(signOAuthState).not.toHaveBeenCalled();
  });

  it("refuses a plan without accounting", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(
      mockStaffContext({
        tenantBilling: {
          tenant_plan: "starter",
          tenant_subscription_status: "active",
          tenant_current_period_end: null,
          tenant_trial_end: null,
        },
      }),
    );
    const res = await begin(req(path));
    expect(res.headers.get("location")).toContain("upgrade=accounting");
    expect(signOAuthState).not.toHaveBeenCalled();
  });

  it("signs the state for this tenant's organisation and user", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
    const res = await begin(req(path));
    expect(res.headers.get("location")?.startsWith(provider)).toBe(true);
    expect(signOAuthState).toHaveBeenCalledWith({ orgId: "o_test", userId: "u_test" });
    // Started from Settings: any setup-chat return marker is cleared.
    expect(res.cookies.get("ai_setup_return")?.value).toBe("");
  });

  it("marks the way back to the setup chat when opened from it", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
    const res = await begin(req(`${path}?from=setup`));
    expect(res.cookies.get("ai_setup_return")?.value).toBe("test-garage");
  });
});

describe("Stripe Connect refresh / return (alert 68)", () => {
  function orgs() {
    return createTableFake({ organizations: [{ id: "o_test", stripe_account_id: "acct_1" }] });
  }

  it("refresh: a pending step-up gets /staff/mfa and no new onboarding link", async () => {
    vi.mocked(requireStaffContext).mockImplementation(mfaPending);
    vi.mocked(createAdminClient).mockReturnValue(orgs().admin as never);
    await expect(stripeRefresh(req("/api/stripe/connect/refresh"))).rejects.toThrow("REDIRECT:/staff/mfa");
    expect(stripe.accountLinks.create).not.toHaveBeenCalled();
  });

  it("refresh: branch staff get no link", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ stripe_connect: true }));
    vi.mocked(createAdminClient).mockReturnValue(orgs().admin as never);
    const res = await stripeRefresh(req("/api/stripe/connect/refresh"));
    expect(res.headers.get("location")).toContain("/staff/settings");
    expect(stripe.accountLinks.create).not.toHaveBeenCalled();
  });

  it("refresh: an owner gets a link for this org's account that returns to the tenant subdomain", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
    vi.mocked(createAdminClient).mockReturnValue(orgs().admin as never);
    const res = await stripeRefresh(req("/api/stripe/connect/refresh"));
    expect(res.headers.get("location")).toBe("https://connect.stripe.test/setup/abc");
    expect(stripe.accountLinks.create).toHaveBeenCalledWith(
      expect.objectContaining({ account: "acct_1", ...connectOnboardingUrls("test-garage") }),
    );
  });

  it("onboarding links come back to the tenant's own subdomain", () => {
    const urls = connectOnboardingUrls("smith-motors");
    expect(new URL(urls.refresh_url).hostname.startsWith("smith-motors.")).toBe(true);
    expect(new URL(urls.return_url).hostname.startsWith("smith-motors.")).toBe(true);
    expect(new URL(urls.return_url).pathname).toBe("/api/stripe/connect/return");
  });

  it("return: a pending step-up changes nothing", async () => {
    vi.mocked(requireStaffContext).mockImplementation(mfaPending);
    const db = orgs();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    await expect(stripeReturn(req("/api/stripe/connect/return"))).rejects.toThrow("REDIRECT:/staff/mfa");
    expect(db.writes).toEqual([]);
  });

  it("return: branch staff change nothing", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ stripe_connect: true }));
    const db = orgs();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    const res = await stripeReturn(req("/api/stripe/connect/return"));
    expect(res.headers.get("location")).toContain("/staff/settings");
    expect(db.writes).toEqual([]);
    expect(stripe.accounts.retrieve).not.toHaveBeenCalled();
  });

  it("return: an admin's visit records this org's account status", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "admin" }));
    const db = orgs();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    const res = await stripeReturn(req("/api/stripe/connect/return"));
    expect(res.headers.get("location")).toContain("/staff/settings?stripe=return");
    expect(db.tables.organizations[0]).toMatchObject({ stripe_charges_enabled: true, stripe_payouts_enabled: true });
  });
});
