import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert 71: the step-up marker named only the user, outlived sign-out
// and worked with any session of that user. Alerts 56 / 66: RLS never saw the
// step-up at all. The step-up route now records the session in
// mfa_verified_sessions (what private.mfa_satisfied() checks) and binds the
// cookie to the same session; sign-out removes both.

const jar = new Map<string, string>();
const deleted: string[] = [];
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    delete: (k: string) => {
      deleted.push(k);
      jar.delete(k);
    },
  }),
}));
vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/tenant-data", () => ({ getCurrentTenant: async () => null }));
vi.mock("@/lib/webauthn/challenge", () => ({ consumeChallenge: vi.fn(async () => "chal") }));
vi.mock("@/lib/webauthn/config", () => ({ getRpId: () => "localtest.me", isOriginAllowed: () => true }));
vi.mock("@simplewebauthn/server", () => ({
  verifyAuthenticationResponse: vi.fn(async () => ({ verified: true, authenticationInfo: { newCounter: 2 } })),
}));
const signOut = vi.fn();
let claims: Record<string, unknown> = { sub: "u_test", session_id: "s_test" };
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "u_test", email: "owner@garage.test" } } }),
      getClaims: async () => ({ data: { claims } }),
      signOut,
    },
  }),
}));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { MFA_COOKIE, readMfaMarker } = await import("@/lib/mfa-cookie");
const { POST: stepUpComplete } = await import("@/app/api/auth/passkey/stepup/complete/route");
const { signOutWithAudit } = await import("@/app/sign-out-action");

const stepUpReq = () =>
  new NextRequest("http://smith-motors.localtest.me:3000/api/auth/passkey/stepup/complete", {
    method: "POST",
    headers: { origin: "http://smith-motors.localtest.me:3000", "content-type": "application/json" },
    body: JSON.stringify({ assertion: { id: "cred_1" } }),
  });

function fixture(sessions: Record<string, unknown>[] = [], opts: { failOn?: string } = {}) {
  return createTableFake(
    {
      webauthn_credentials: [{ credential_id: "cred_1", user_id: "u_test", public_key: "AQ==", counter: 1, transports: [] }],
      mfa_verified_sessions: sessions,
    },
    opts,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  jar.clear();
  deleted.length = 0;
  claims = { sub: "u_test", session_id: "s_test" };
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-signing-secret";
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
});

describe("passkey step-up records the session", () => {
  it("writes the session row RLS checks and a cookie bound to the same session", async () => {
    const db = fixture();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    const res = await stepUpComplete(stepUpReq());
    expect(res.status).toBe(200);
    expect(db.writes).toContainEqual(
      expect.objectContaining({
        table: "mfa_verified_sessions",
        op: "upsert",
        values: expect.objectContaining({ session_id: "s_test", user_id: "u_test" }),
      }),
    );
    const cookie = res.cookies.get(MFA_COOKIE);
    expect(cookie?.httpOnly).toBe(true);
    expect(await readMfaMarker(cookie?.value)).toEqual({ userId: "u_test", sessionId: "s_test" });
  });

  it("prunes rows past the 12-hour cap", async () => {
    const db = fixture([
      { session_id: "s_old", user_id: "u_x", verified_at: new Date(Date.now() - 13 * 3600_000).toISOString() },
      { session_id: "s_recent", user_id: "u_x", verified_at: new Date(Date.now() - 3600_000).toISOString() },
    ]);
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    await stepUpComplete(stepUpReq());
    const ids = db.tables.mfa_verified_sessions.map((r) => r.session_id);
    expect(ids).not.toContain("s_old");
    expect(ids).toContain("s_recent");
  });

  it("no session id: no row, no cookie", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ sessionId: null }));
    const db = fixture();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    const res = await stepUpComplete(stepUpReq());
    expect(res.status).toBe(401);
    expect(res.cookies.get(MFA_COOKIE)).toBeUndefined();
    expect(db.writes.filter((w) => w.table === "mfa_verified_sessions")).toEqual([]);
  });

  it("if the row can't be written, no cookie either (app and RLS stay in step)", async () => {
    const db = fixture([], { failOn: "mfa_verified_sessions" });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    const res = await stepUpComplete(stepUpReq());
    expect(res.status).toBe(500);
    expect(res.cookies.get(MFA_COOKIE)).toBeUndefined();
  });
});

describe("sign-out ends the step-up", () => {
  it("drops this session's row and the cookie, and leaves other sessions alone", async () => {
    const db = fixture([
      { session_id: "s_test", user_id: "u_test", verified_at: new Date().toISOString() },
      { session_id: "s_phone", user_id: "u_test", verified_at: new Date().toISOString() },
    ]);
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    jar.set(MFA_COOKIE, "anything");
    await signOutWithAudit("staff");
    expect(db.tables.mfa_verified_sessions.map((r) => r.session_id)).toEqual(["s_phone"]);
    expect(deleted).toContain(MFA_COOKIE);
    expect(signOut).toHaveBeenCalled();
  });

  it("still clears the cookie when the token has no session id", async () => {
    claims = { sub: "u_test" };
    const db = fixture([{ session_id: "s_test", user_id: "u_test", verified_at: new Date().toISOString() }]);
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    await signOutWithAudit("staff");
    expect(db.tables.mfa_verified_sessions).toHaveLength(1);
    expect(deleted).toContain(MFA_COOKIE);
    expect(signOut).toHaveBeenCalled();
  });
});
