import { describe, it, expect, vi, beforeEach } from "vitest";

// The implicit-flow bridge (admin-generated magic links and invites). AI Scan
// alerts #60 / #65: it must never keep a password set before the email was
// confirmed, and must not hand out session cookies if that can't be settled.

const setSession = vi.fn();
const getUser = vi.fn();
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, opts: { cookies: { setAll: (c: unknown[]) => void } }) => ({
    auth: {
      setSession: async (...a: unknown[]) => {
        opts.cookies.setAll([{ name: "sb-access-token", value: "session", options: {} }]);
        return setSession(...a);
      },
      getUser,
    },
  }),
}));
const updateUserById = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ auth: { admin: { updateUserById } } }),
}));
vi.mock("@/lib/rate-limit", () => ({ enforceRateLimit: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/tenant-data", () => ({
  resolvePortalForUser: vi.fn(async () => ({ portal: "staff", organizationId: "o_1" })),
}));

const { POST } = await import("./route");

const SAME_ORIGIN = { origin: "https://smith-motors.example", "x-forwarded-host": "smith-motors.example" };
const post = (headers: Record<string, string> = SAME_ORIGIN) =>
  POST(
    new Request("https://smith-motors.example/api/auth/set-session", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ access_token: "at", refresh_token: "rt" }),
    }) as never,
  );

const flagged = { id: "u_1", email: "a@b.test", app_metadata: { password_unverified: true } };

beforeEach(() => {
  vi.clearAllMocks();
  setSession.mockResolvedValue({ error: null });
  getUser.mockResolvedValue({ data: { user: { id: "u_1", email: "a@b.test", app_metadata: {} } } });
  updateUserById.mockResolvedValue({ data: {}, error: null });
});

describe("/api/auth/set-session", () => {
  it("replaces a password set before the email was confirmed", async () => {
    getUser.mockResolvedValue({ data: { user: flagged } });
    const res = await post();
    expect(res.status).toBe(200);
    expect(updateUserById).toHaveBeenCalledWith("u_1", {
      password: expect.any(String),
      app_metadata: { password_unverified: null },
    });
  });

  it("answers without the session cookies if it can't be settled", async () => {
    getUser.mockResolvedValue({ data: { user: flagged } });
    updateUserById.mockResolvedValue({ data: null, error: { message: "boom" } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post();
    expect(res.status).toBe(500);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("signs an ordinary account in untouched", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("sb-access-token=session");
    expect(updateUserById).not.toHaveBeenCalled();
  });

  // AI Scan alert #69: another site could POST someone else's tokens here and
  // sign the visitor in as that account.
  it("refuses tokens posted from another site", async () => {
    const res = await post({ origin: "https://evil.example", "x-forwarded-host": "smith-motors.example" });
    expect(res.status).toBe(403);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(setSession).not.toHaveBeenCalled();
  });

  it("refuses a POST with no Origin", async () => {
    const res = await post({ "x-forwarded-host": "smith-motors.example" });
    expect(res.status).toBe(403);
    expect(setSession).not.toHaveBeenCalled();
  });
});
