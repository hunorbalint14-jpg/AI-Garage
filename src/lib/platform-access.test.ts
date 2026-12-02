import { describe, it, expect, vi, beforeEach } from "vitest";

const logAudit = vi.fn();
vi.mock("@/lib/audit", () => ({ logAudit: (...a: unknown[]) => logAudit(...a) }));
// Redis unset → exercises the per-isolate dedup fallback.
vi.mock("@/lib/redis", () => ({ redis: null }));

import {
  recordPlatformTenantAccess,
  platformAccessDedupKey,
  platformAdminHomeUrl,
} from "./platform-access";
import type { StaffContext } from "./staff-context";

function ctx(over: Partial<StaffContext> & { sessionId?: string } = {}): StaffContext {
  const { sessionId = "sess-1", ...rest } = over;
  const loc = { id: "loc-1", slug: "bristol", name: "Bristol Branch", live_at: null };
  return {
    user: { id: "user-1", email: "op@example.com", fullName: "Op" },
    organization: { id: "org-1", slug: "acme", name: "Acme", primary_location_id: "loc-1" },
    location: loc,
    activeLocation: loc,
    accessibleLocations: [loc],
    orgRole: "owner",
    locationRole: null,
    locationPermissions: null,
    motTester: false,
    motQcReviewer: false,
    platformAccess: true,
    supabase: {
      auth: { getClaims: async () => ({ data: { claims: { session_id: sessionId } } }) },
    } as unknown as StaffContext["supabase"],
    ...rest,
  } as StaffContext;
}

describe("recordPlatformTenantAccess", () => {
  beforeEach(() => logAudit.mockReset());

  it("does nothing for ordinary members", async () => {
    await recordPlatformTenantAccess(ctx({ platformAccess: false }));
    expect(logAudit).not.toHaveBeenCalled();
  });

  it("writes one platform.tenant_access row into the garage's own log", async () => {
    await recordPlatformTenantAccess(ctx({ sessionId: "s-first" }));
    expect(logAudit).toHaveBeenCalledTimes(1);
    expect(logAudit.mock.calls[0][0]).toMatchObject({
      organizationId: "org-1",
      actorUserId: "user-1",
      action: "platform.tenant_access",
      entityId: "loc-1",
    });
  });

  it("dedups repeat navigations within the same session", async () => {
    await recordPlatformTenantAccess(ctx({ sessionId: "s-dup" }));
    await recordPlatformTenantAccess(ctx({ sessionId: "s-dup" }));
    await recordPlatformTenantAccess(ctx({ sessionId: "s-dup" }));
    expect(logAudit).toHaveBeenCalledTimes(1);
  });

  it("logs again for a new session or a different garage", async () => {
    await recordPlatformTenantAccess(ctx({ sessionId: "s-a" }));
    await recordPlatformTenantAccess(ctx({ sessionId: "s-b" }));
    await recordPlatformTenantAccess(
      ctx({
        sessionId: "s-b",
        organization: { id: "org-2", slug: "other", name: "Other", primary_location_id: null },
      }),
    );
    expect(logAudit).toHaveBeenCalledTimes(3);
  });

  it("never throws when the claims lookup fails", async () => {
    const broken = ctx({
      supabase: {
        auth: { getClaims: async () => { throw new Error("boom"); } },
      } as unknown as StaffContext["supabase"],
    });
    await expect(recordPlatformTenantAccess(broken)).resolves.toBeUndefined();
  });
});

describe("platformAccessDedupKey", () => {
  it("scopes by operator, org and session", () => {
    expect(platformAccessDedupKey("u", "o", "s")).toBe("platformaccess:u:o:s");
  });
});

describe("platformAdminHomeUrl", () => {
  it("uses https on the production root", () => {
    expect(platformAdminHomeUrl("ai-garage.co.uk")).toBe("https://admin.ai-garage.co.uk/admin");
  });
  it("uses http and keeps the port for local dev roots", () => {
    expect(platformAdminHomeUrl("localtest.me:3000")).toBe("http://admin.localtest.me:3000/admin");
  });
  it("falls back to the production root when unset", () => {
    expect(platformAdminHomeUrl("")).toBe("https://admin.ai-garage.co.uk/admin");
  });
});
