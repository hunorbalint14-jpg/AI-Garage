import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #63: x-tenant-slug / x-platform-host / x-pathname are set by
// the proxy for the app to trust, but a client could send its own copies and
// they were forwarded whenever the proxy didn't overwrite them (x-platform-host
// on a tenant host, x-tenant-slug on the admin or root host).

const getClaims = vi.fn();
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getClaims, signOut: vi.fn() } }),
}));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const { logAudit } = await import("@/lib/audit");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { updateSession, INTERNAL_REQUEST_HEADERS } = await import("./middleware");

const SPOOFED = { "x-platform-host": "1", "x-tenant-slug": "victim-garage", "x-pathname": "/admin" };

// NextResponse.next({ request: { headers } }) hands the app its request
// headers as x-middleware-request-<name>.
const forwarded = (res: Response, name: string) => res.headers.get(`x-middleware-request-${name}`);

beforeEach(() => {
  vi.clearAllMocks();
  getClaims.mockResolvedValue({ data: { claims: null } });
});

const HOUR = 3600;
const signedInHoursAgo = (hours: number) => ({
  sub: "u_1",
  email: "a@b.test",
  amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - hours * HOUR }],
});

describe("updateSession request headers", () => {
  it("drops client copies of every proxy-set header", async () => {
    const res = await updateSession(new NextRequest("https://ai-garage.test/", { headers: SPOOFED }), {});
    for (const name of INTERNAL_REQUEST_HEADERS) expect(forwarded(res, name)).toBeNull();
  });

  it("forwards only the proxy's own values", async () => {
    const res = await updateSession(new NextRequest("https://acme.ai-garage.test/staff", { headers: SPOOFED }), {
      "x-tenant-slug": "acme",
      "x-pathname": "/staff",
    });
    expect(forwarded(res, "x-tenant-slug")).toBe("acme");
    expect(forwarded(res, "x-pathname")).toBe("/staff");
    expect(forwarded(res, "x-platform-host")).toBeNull();
  });

  it("keeps ordinary request headers", async () => {
    const res = await updateSession(
      new NextRequest("https://acme.ai-garage.test/", { headers: { ...SPOOFED, "user-agent": "UA", "x-forwarded-for": "1.2.3.4" } }),
      { "x-tenant-slug": "acme" },
    );
    expect(forwarded(res, "user-agent")).toBe("UA");
    expect(forwarded(res, "x-forwarded-for")).toBe("1.2.3.4");
  });
});

describe("session-timeout audit", () => {
  const expire = (headers: Record<string, string>, extras: Record<string, string>) => {
    getClaims.mockResolvedValue({ data: { claims: signedInHoursAgo(13) } });
    const db = createTableFake({
      organizations: [
        { id: "o_acme", slug: "acme" },
        { id: "o_victim", slug: "victim-garage" },
      ],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    return updateSession(
      new NextRequest("https://acme.ai-garage.test/staff", {
        headers,
      }),
      extras,
    );
  };

  it("files the logout under the organisation the proxy resolved", async () => {
    await expire({}, { "x-tenant-slug": "acme" });
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "auth.logout", organizationId: "o_acme" }));
  });

  it("never under one named by a client header", async () => {
    await expire({ "x-tenant-slug": "victim-garage" }, {});
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "auth.logout", organizationId: null }));
  });
});

describe("12-hour limit", () => {
  const visit = (claims: unknown, path = "/staff", cookie = "") => {
    getClaims.mockResolvedValue({ data: { claims } });
    return updateSession(new NextRequest(`https://acme.ai-garage.test${path}`, { headers: { cookie } }), {});
  };

  it("lets a recent sign-in through and tells the page when it ends", async () => {
    const claims = signedInHoursAgo(1);
    const res = await visit(claims);
    expect(res.headers.get("location")).toBeNull();
    const cookie = res.cookies.get("ai_session_expires_at");
    expect(cookie?.value).toBe(String((claims.amr[0].timestamp + 12 * HOUR) * 1000));
    expect(cookie?.httpOnly).toBeFalsy();
  });

  // The old limit lived in a 7-day cookie: once that was gone, a login left
  // for longer got a fresh 12 hours without signing in.
  it("signs out an old login that carries no cookie at all", async () => {
    const res = await visit(signedInHoursAgo(8 * 24));
    expect(res.headers.get("location")).toBe("https://acme.ai-garage.test/staff/login?expired=1");
  });

  it("ignores an edited expiry cookie", async () => {
    const res = await visit(signedInHoursAgo(13), "/dashboard", `ai_session_expires_at=${Date.now() + 1e9}`);
    expect(res.headers.get("location")).toBe("https://acme.ai-garage.test/login?expired=1");
  });

  it("treats a token with no sign-in time as expired", async () => {
    const res = await visit({ sub: "u_1" }, "/api/x");
    expect(res.status).toBe(401);
  });
});
