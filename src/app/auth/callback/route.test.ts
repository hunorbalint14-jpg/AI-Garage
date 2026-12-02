import { describe, it, expect, vi } from "vitest";

// The no-code branch returns an inline HTML bridge that embeds `next` (from
// the URL) and a fallback built from the Host header. AI Scan alert #10: a
// "</script>" in either used to close the bridge script and run the attacker's.

vi.mock("@supabase/ssr", () => ({ createServerClient: vi.fn() }));
vi.mock("@/lib/reset-token", () => ({ signResetToken: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/tenant-data", () => ({ resolvePortalForUser: vi.fn(), getCurrentTenant: vi.fn() }));

const { GET } = await import("./route");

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
