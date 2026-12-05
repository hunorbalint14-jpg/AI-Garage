import { describe, it, expect, vi, beforeEach } from "vitest";

// The no-code branch returns an inline HTML bridge that embeds `next` (from
// the URL) and a fallback built from the Host header. AI Scan alert #10: a
// "</script>" in either used to close the bridge script and run the attacker's.

vi.mock("@supabase/ssr", () => ({ createServerClient: vi.fn() }));
vi.mock("@/lib/reset-token", () => ({ signResetToken: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/tenant-data", () => ({ resolvePortalForUser: vi.fn(), getCurrentTenant: vi.fn() }));
const updateUserById = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ auth: { admin: { updateUserById } } }),
}));

const { GET } = await import("./route");
const { createServerClient } = await import("@supabase/ssr");
const { resolvePortalForUser } = await import("@/lib/tenant-data");

async function bridge(qs: string, host = "smith-motors.ai-garage.test") {
  const req = new Request(`https://smith-motors.ai-garage.test/auth/callback?${qs}`, { headers: { host } });
  const res = await GET(req as never);
  return { res, html: await res.text() };
}

describe("/auth/callback implicit-flow bridge", () => {
  it("still navigates to a normal next path", async () => {
    const { res, html } = await bridge("next=/staff/select-branch");
    expect(res.status).toBe(200);
    expect(html).toContain('window.location.replace("/staff/select-branch")');
  });

  it("cannot be broken out of with </script> in next", async () => {
    const payload = encodeURIComponent("/x</script><script>alert(document.domain)</script>");
    const { html } = await bridge(`next=${payload}`);
    // Exactly one script element: the bridge's own.
    expect(html.match(/<script/gi)).toHaveLength(1);
    expect(html.match(/<\/script>/gi)).toHaveLength(1);
    expect(html).toContain("\\u003c/script\\u003e");
  });

  it("cannot be broken out of through the Host header either", async () => {
    const { html } = await bridge("next=/dashboard", "evil</script><script>alert(1)//.test");
    expect(html.match(/<script/gi)).toHaveLength(1);
    expect(html.match(/<\/script>/gi)).toHaveLength(1);
  });

  it("falls back to /dashboard for an off-site or whitespace-smuggled next", async () => {
    for (const next of ["//evil.example", "/%09/evil.example", "https://evil.example"]) {
      const { html } = await bridge(`next=${next}`);
      expect(html).toContain('window.location.replace("/dashboard")');
    }
  });
});

// PKCE magic links (customer "Email link", recovery). AI Scan alert #65: a
// password set before the email was confirmed must not survive the sign-in,
// and no session cookies are written if it can't be replaced.
describe("/auth/callback code exchange", () => {
  let user: { id: string; email: string; app_metadata: Record<string, unknown> };

  beforeEach(() => {
    vi.clearAllMocks();
    user = { id: "u_1", email: "cara@example.com", app_metadata: {} };
    vi.mocked(createServerClient).mockImplementation(((
      _u: string,
      _k: string,
      opts: { cookies: { setAll: (c: unknown[]) => void } },
    ) => ({
      auth: {
        exchangeCodeForSession: async () => {
          opts.cookies.setAll([{ name: "sb-access-token", value: "session", options: {} }]);
          return { error: null };
        },
        getUser: async () => ({ data: { user } }),
      },
    })) as never);
    vi.mocked(resolvePortalForUser).mockResolvedValue({ portal: "customer", organizationId: "o_1" } as never);
    updateUserById.mockResolvedValue({ data: {}, error: null });
  });

  const exchange = () =>
    GET(
      new Request("https://smith-motors.ai-garage.test/auth/callback?code=c1&next=/dashboard", {
        headers: { host: "smith-motors.ai-garage.test" },
      }) as never,
    );

  it("replaces a password set before the email was confirmed", async () => {
    user.app_metadata = { password_unverified: true };
    const res = await exchange();
    expect(updateUserById).toHaveBeenCalledWith("u_1", {
      password: expect.any(String),
      app_metadata: { password_unverified: null },
    });
    expect(res.headers.get("location")).toBe("https://smith-motors.ai-garage.test/dashboard");
    expect(res.headers.get("set-cookie")).toContain("sb-access-token=session");
  });

  it("writes no session cookies if it can't be replaced", async () => {
    user.app_metadata = { password_unverified: true };
    updateUserById.mockResolvedValue({ data: null, error: { message: "boom" } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await exchange();
    expect(res.headers.get("location")).toBe("https://smith-motors.ai-garage.test/login?error=auth-callback-failed");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("leaves an ordinary account's password alone", async () => {
    await exchange();
    expect(updateUserById).not.toHaveBeenCalled();
  });
});
