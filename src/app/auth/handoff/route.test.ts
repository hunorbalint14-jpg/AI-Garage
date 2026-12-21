import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { handoffBindingCookie, HANDOFF_BIND_COOKIE } from "@/lib/handoff-binding";

const verifyOtp = vi.fn();
const signOut = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { verifyOtp, signOut } }),
}));
const updateUserById = vi.fn();
const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ auth: { admin: { updateUserById } }, rpc }),
}));

vi.mock("@/lib/tenant-data", () => ({ resolvePortalForUser: vi.fn(), getCurrentTenant: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));

const { resolvePortalForUser } = await import("@/lib/tenant-data");
const { logAudit } = await import("@/lib/audit");
const { GET, POST } = await import("./route");

// A password set before the email was confirmed (migration 20261205160000).
const flagged = { id: "u_1", app_metadata: { password_unverified: true } };

const BASE = "https://smith-motors.example/auth/handoff";

// A GET from the browser the link was minted for: it holds the binding cookie.
const call = (qs: string) => {
  const tokenHash = new URLSearchParams(qs).get("token_hash") ?? "";
  const bind = handoffBindingCookie(tokenHash);
  return GET(new NextRequest(`${BASE}?${qs}`, { headers: { cookie: `${bind.name}=${bind.value}` } }));
};

// A GET from anywhere else: an emailed link, or one someone sent the victim.
const unbound = (qs: string, cookie?: string) =>
  GET(new NextRequest(`${BASE}?${qs}`, cookie ? { headers: { cookie } } : undefined));

const post = (fields: Record<string, string>, headers: Record<string, string>) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return POST(new NextRequest(BASE, { method: "POST", headers, body }));
};
const SAME_ORIGIN = { origin: "https://smith-motors.example", "x-forwarded-host": "smith-motors.example" };

beforeEach(() => {
  verifyOtp.mockReset();
  verifyOtp.mockResolvedValue({ data: { user: { id: "u_1", app_metadata: {} } }, error: null });
  signOut.mockReset();
  updateUserById.mockReset();
  updateUserById.mockResolvedValue({ data: {}, error: null });
  rpc.mockReset();
  rpc.mockResolvedValue({ data: "victim@example.com", error: null });
});

describe("/auth/handoff", () => {
  it("redeems a magic-link token by default and goes to next", async () => {
    const res = await call("token_hash=t1&next=/staff/select-branch");
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "t1", type: "magiclink" });
    expect(res.headers.get("location")).toBe("/staff/select-branch");
  });

  it("redeems a signup confirmation token when asked", async () => {
    await call("token_hash=t2&next=/dashboard&type=signup");
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "t2", type: "signup" });
  });

  it("ignores token types it doesn't mint", async () => {
    await call("token_hash=t3&next=/dashboard&type=email_change");
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "t3", type: "magiclink" });
  });

  describe("an Email link sign-in", () => {
    const fields = { token_hash: "s1", next: "/dashboard", intent: "signin" };
    beforeEach(() => vi.mocked(logAudit).mockClear());

    it("keeps its intent through the confirm page", async () => {
      const html = await (await unbound("token_hash=s1&next=/dashboard&intent=signin")).text();
      expect(html).toContain('<input type="hidden" name="intent" value="signin">');
    });

    it("signs a customer in to their dashboard and records the login", async () => {
      vi.mocked(resolvePortalForUser).mockResolvedValue({ portal: "customer", organizationId: "o_1" });
      const res = await post(fields, SAME_ORIGIN);
      expect(res.headers.get("location")).toBe("/dashboard");
      expect(logAudit).toHaveBeenCalledWith(
        expect.objectContaining({ action: "auth.login", actorUserId: "u_1", organizationId: "o_1" }),
      );
    });

    it("sends staff to the staff portal", async () => {
      vi.mocked(resolvePortalForUser).mockResolvedValue({ portal: "staff", organizationId: "o_1" });
      expect((await post(fields, SAME_ORIGIN)).headers.get("location")).toBe("/staff/select-branch");
    });

    it("replaces a password set before the email was confirmed", async () => {
      vi.mocked(resolvePortalForUser).mockResolvedValue({ portal: "customer", organizationId: "o_1" });
      verifyOtp.mockResolvedValue({ data: { user: flagged }, error: null });
      await post(fields, SAME_ORIGIN);
      expect(updateUserById).toHaveBeenCalledWith("u_1", expect.objectContaining({ password: expect.any(String) }));
    });

    it("records a dead link and returns to the customer sign-in", async () => {
      verifyOtp.mockResolvedValue({ data: { user: null }, error: { message: "Token has expired" } });
      const res = await post(fields, SAME_ORIGIN);
      expect(res.headers.get("location")).toMatch(/^\/login\?error=handoff-failed/);
      expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "auth.login_failed" }));
    });
  });

  describe("a password-reset link", () => {
    it("names the account and isn't spent until the visitor continues", async () => {
      const html = await (await unbound("token_hash=r1&next=/reset-password&type=recovery")).text();
      expect(verifyOtp).not.toHaveBeenCalled();
      expect(html).toContain("This link resets the password for <strong>victim@example.com</strong>.");
      expect(html).toContain('<input type="hidden" name="type" value="recovery">');
    });

    it("goes to the new-password form with a token for that account, whatever next says", async () => {
      const res = await post({ token_hash: "r2", next: "/staff", type: "recovery" }, SAME_ORIGIN);
      expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "r2", type: "recovery" });
      const location = res.headers.get("location")!;
      expect(location).toMatch(/^\/reset-password\?t=/);
      const token = JSON.parse(Buffer.from(location.split("t=")[1], "base64url").toString());
      expect(token.uid).toBe("u_1");
    });

    it("offers a new link when it is expired or already used", async () => {
      verifyOtp.mockResolvedValue({ data: { user: null }, error: { message: "Token has expired" } });
      const res = await post({ token_hash: "r3", type: "recovery" }, SAME_ORIGIN);
      expect(res.headers.get("location")).toMatch(/^\/reset-password\?error=/);
      expect(res.headers.get("location")).not.toContain("t=ey");
    });
  });

  it("sends a failed customer confirmation to the customer sign-in, staff to the staff sign-in", async () => {
    verifyOtp.mockResolvedValue({ data: { user: null }, error: { message: "Token has expired" } });
    const customer = await call("token_hash=t4&next=/dashboard");
    expect(customer.headers.get("location")).toMatch(/^\/login\?error=handoff-failed/);
    const staff = await call("token_hash=t5&next=/staff");
    expect(staff.headers.get("location")).toMatch(/^\/staff\/login\?error=handoff-failed/);
  });

  // The confirm page's CSP has form-action 'self': its POST may only redirect
  // to the same origin, and request.url's origin isn't always the browser's
  // host (localhost under next dev). A relative Location is always same-host.
  it("redirects with a same-host relative Location", async () => {
    const bound = await call("token_hash=t20&next=/staff");
    expect(bound.status).toBe(303);
    expect(bound.headers.get("location")).toBe("/staff");
    const posted = await post({ token_hash: "t21", next: "/dashboard" }, SAME_ORIGIN);
    expect(posted.headers.get("location")).toBe("/dashboard");
    expect((await unbound("next=/staff")).headers.get("location")).toBe("/staff/login?error=missing-token");
  });

  // AI Scan alerts #60 / #65: whoever registered an address set its password.
  // Redeeming an emailed link proves the inbox, not that password.
  describe("a password set before the email was confirmed", () => {
    it("is replaced by an ordinary sign-in link, and the flag cleared", async () => {
      verifyOtp.mockResolvedValue({ data: { user: flagged }, error: null });
      const res = await call("token_hash=t7&next=/admin");
      expect(updateUserById).toHaveBeenCalledWith("u_1", {
        password: expect.stringMatching(/^[A-Za-z0-9_-]{40,}$/),
        app_metadata: { password_unverified: null },
      });
      expect(res.headers.get("location")).toBe("/admin");
    });

    it("is kept by the confirmation link sent straight after registering", async () => {
      verifyOtp.mockResolvedValue({ data: { user: flagged }, error: null });
      await call("token_hash=t8&next=/dashboard&type=signup&intent=confirm");
      expect(updateUserById).toHaveBeenCalledWith("u_1", { app_metadata: { password_unverified: null } });
    });

    it("signs the session back out if it can't be settled", async () => {
      verifyOtp.mockResolvedValue({ data: { user: flagged }, error: null });
      updateUserById.mockResolvedValue({ data: null, error: { message: "boom" } });
      const res = await call("token_hash=t9&next=/staff");
      expect(signOut).toHaveBeenCalled();
      expect(res.headers.get("location")).toBe("/staff/login?error=handoff-failed");
    });

    it("leaves accounts without the flag alone", async () => {
      await call("token_hash=t10&next=/staff");
      expect(updateUserById).not.toHaveBeenCalled();
    });
  });

  it("refuses an off-site next", async () => {
    const res = await call("token_hash=t6&next=//evil.example/x");
    expect(res.headers.get("location")).toBe("/staff");
  });

  it("spends the binding cookie once the link is redeemed", async () => {
    const res = await call("token_hash=t11&next=/staff");
    expect(res.headers.get("set-cookie")).toMatch(new RegExp(`^${HANDOFF_BIND_COOKIE}=;.*Max-Age=0`, "i"));
  });

  // AI Scan alert #69: an attacker mints a link for their own account and
  // sends it to a victim, whose browser would end up signed in as them.
  describe("a link opened without this browser's binding cookie", () => {
    it("is not redeemed; the page names the account it signs in to", async () => {
      const res = await unbound("token_hash=t12&next=/dashboard&type=signup&intent=confirm");
      expect(verifyOtp).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenCalledWith("email_link_account", { p_token_hash: "t12" });
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain("This link signs you in as <strong>victim@example.com</strong>.");
      expect(html).toContain('<form method="post" action="/auth/handoff">');
      expect(html).toContain('<input type="hidden" name="token_hash" value="t12">');
      expect(html).toContain('<input type="hidden" name="next" value="/dashboard">');
      expect(html).toContain('<input type="hidden" name="type" value="signup">');
      expect(html).toContain('<input type="hidden" name="intent" value="confirm">');
    });

    it("can't be framed, cached or leak its token in a Referer", async () => {
      const res = await unbound("token_hash=t13&next=/staff");
      expect(res.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("cache-control")).toBe("no-store");
      // Not no-referrer: that makes the browser send "Origin: null" on the
      // Continue POST, which the same-origin check refuses (403).
      expect(res.headers.get("referrer-policy")).toBe("same-origin");
    });

    it("escapes what it echoes into the page", async () => {
      rpc.mockResolvedValue({ data: `"><script>x</script>@example.com`, error: null });
      const html = await (await unbound(`token_hash=${encodeURIComponent(`a"><b>`)}&next=/staff`)).text();
      expect(html).not.toContain("<script>");
      expect(html).not.toContain(`"><b>`);
      expect(html).toContain("&quot;&gt;&lt;script&gt;x&lt;/script&gt;@example.com");
      expect(html).toContain('value="a&quot;&gt;&lt;b&gt;"');
    });

    it("still asks, without naming anyone, when the account can't be looked up", async () => {
      rpc.mockResolvedValue({ data: null, error: null });
      const html = await (await unbound("token_hash=t14&next=/staff")).text();
      expect(verifyOtp).not.toHaveBeenCalled();
      expect(html).toContain("This link signs you in as the account this link was sent to.");
    });

    it("isn't redeemed by a binding cookie minted for a different link", async () => {
      const other = handoffBindingCookie("some-other-token");
      await unbound("token_hash=t15&next=/staff", `${other.name}=${other.value}`);
      expect(verifyOtp).not.toHaveBeenCalled();
    });

    it("is redeemed by the page's own same-origin POST", async () => {
      const res = await post(
        { token_hash: "t16", next: "/dashboard", type: "signup", intent: "confirm" },
        SAME_ORIGIN,
      );
      expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "t16", type: "signup" });
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("/dashboard");
    });

    it("keeps the registration-confirm intent through the POST", async () => {
      verifyOtp.mockResolvedValue({ data: { user: flagged }, error: null });
      await post({ token_hash: "t17", next: "/dashboard", type: "signup", intent: "confirm" }, SAME_ORIGIN);
      expect(updateUserById).toHaveBeenCalledWith("u_1", { app_metadata: { password_unverified: null } });
    });

    it("refuses a POST from another site", async () => {
      const res = await post(
        { token_hash: "t18", next: "/staff" },
        { origin: "https://evil.example", "x-forwarded-host": "smith-motors.example" },
      );
      expect(res.status).toBe(403);
      expect(verifyOtp).not.toHaveBeenCalled();
    });

    it("refuses a POST whose Origin is null", async () => {
      const res = await post({ token_hash: "t20", next: "/staff" }, { origin: "null", "x-forwarded-host": "smith-motors.example" });
      expect(res.status).toBe(403);
    });

    it("refuses a POST with no Origin", async () => {
      const res = await post({ token_hash: "t19", next: "/staff" }, { "x-forwarded-host": "smith-motors.example" });
      expect(res.status).toBe(403);
      expect(verifyOtp).not.toHaveBeenCalled();
    });
  });
});
