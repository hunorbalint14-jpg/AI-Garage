import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert 72: with owner MFA enforced, a first passkey needs a code
// emailed to the account's own address, entered in the same session.

vi.mock("@/lib/mfa", () => ({ hasVerifiedMfa: vi.fn(async () => false), isOwnerMfaEnforced: vi.fn() }));
vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: vi.fn(async () => ({ ok: true })),
  tooManyAttemptsError: (s: number) => ({ error: `Too many attempts (${s}s)` }),
}));
vi.mock("@/lib/webauthn/enrolment-code-email", () => ({ sendPasskeyEnrolmentCodeEmail: vi.fn(async () => true) }));

const { isOwnerMfaEnforced } = await import("@/lib/mfa");
const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { enforceRateLimit } = await import("@/lib/rate-limit");
const { sendPasskeyEnrolmentCodeEmail } = await import("@/lib/webauthn/enrolment-code-email");
const { logAudit } = await import("@/lib/audit");
const lib = await import("./enrolment-code");
const { POST: sendRoute } = await import("@/app/api/auth/passkey/enrolment-code/send/route");
const { POST: verifyRoute } = await import("@/app/api/auth/passkey/enrolment-code/verify/route");

const WHO = { userId: "u_test", sessionId: "s_test" };
const NOW = Date.parse("2026-12-06T10:00:00Z");
const ORIGIN = "http://smith-motors.localtest.me:3000";

function db(creds: string[] = [], opts: { confirmed?: boolean; email?: string } = {}) {
  return createTableFake(
    {
      webauthn_credentials: creds.map((id) => ({ id, credential_id: id, user_id: "u_test" })),
      passkey_enrolment_codes: [],
    },
    {
      users: [
        {
          id: "u_test",
          email: opts.email ?? "owner@account.test",
          email_confirmed_at: opts.confirmed === false ? null : "2026-01-01T00:00:00Z",
        },
      ],
    },
  );
}

const post = (path: string, body?: unknown, origin: string | null = ORIGIN) =>
  new NextRequest(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      host: "smith-motors.localtest.me:3000",
      ...(origin ? { origin } : {}),
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
  vi.mocked(isOwnerMfaEnforced).mockResolvedValue(true);
});

describe("enrolment code lib", () => {
  it("stores only a hash of a 6-digit code, bound to the session, expiring in 10 minutes", async () => {
    const d = db();
    const code = await lib.issueEnrolmentCode(d.admin as never, WHO, NOW);
    expect(code).toMatch(/^\d{6}$/);
    const [row] = d.tables.passkey_enrolment_codes;
    expect(row).toMatchObject({ user_id: "u_test", session_id: "s_test", attempts: 0, verified_at: null });
    expect(row.code_hash).not.toContain(code!);
    expect(row.expires_at).toBe(new Date(NOW + 10 * 60_000).toISOString());
  });

  it("a new code replaces the old one", async () => {
    const d = db();
    const first = await lib.issueEnrolmentCode(d.admin as never, WHO, NOW);
    const second = await lib.issueEnrolmentCode(d.admin as never, WHO, NOW);
    expect(d.tables.passkey_enrolment_codes).toHaveLength(1);
    if (first !== second) {
      expect(await lib.verifyEnrolmentCode(d.admin as never, WHO, first!, NOW)).toMatchObject({ ok: false });
    }
  });

  it("the right code in the same session becomes a proof", async () => {
    const d = db();
    const code = await lib.issueEnrolmentCode(d.admin as never, WHO, NOW);
    expect(await lib.verifyEnrolmentCode(d.admin as never, WHO, ` ${code!.slice(0, 3)} ${code!.slice(3)} `, NOW + 1000)).toEqual({ ok: true });
    expect(await lib.hasEnrolmentProof(d.admin as never, WHO, NOW + 2000)).toBe(true);
    expect(await lib.hasEnrolmentProof(d.admin as never, WHO, NOW + 1000 + 15 * 60_000 + 1)).toBe(false);
  });

  it("refuses the code from another session", async () => {
    const d = db();
    const code = await lib.issueEnrolmentCode(d.admin as never, WHO, NOW);
    const other = { userId: "u_test", sessionId: "s_other" };
    expect(await lib.verifyEnrolmentCode(d.admin as never, other, code!, NOW)).toEqual({
      ok: false,
      error: "No code is waiting for this sign-in. Send a new one.",
    });
    expect(await lib.hasEnrolmentProof(d.admin as never, other, NOW)).toBe(false);
  });

  it("a proof from one session doesn't carry to another", async () => {
    const d = db();
    const code = await lib.issueEnrolmentCode(d.admin as never, WHO, NOW);
    expect(await lib.verifyEnrolmentCode(d.admin as never, WHO, code!, NOW)).toEqual({ ok: true });
    expect(await lib.hasEnrolmentProof(d.admin as never, { userId: "u_test", sessionId: "s_other" }, NOW)).toBe(false);
    expect(await lib.hasEnrolmentProof(d.admin as never, WHO, NOW)).toBe(true);
  });

  it("refuses an expired code", async () => {
    const d = db();
    const code = await lib.issueEnrolmentCode(d.admin as never, WHO, NOW);
    expect(await lib.verifyEnrolmentCode(d.admin as never, WHO, code!, NOW + 10 * 60_000)).toMatchObject({
      ok: false,
      error: expect.stringContaining("expired"),
    });
  });

  it("counts wrong guesses and stops after 5, even for the right code", async () => {
    const d = db();
    const code = await lib.issueEnrolmentCode(d.admin as never, WHO, NOW);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      expect(await lib.verifyEnrolmentCode(d.admin as never, WHO, wrong, NOW)).toMatchObject({ ok: false });
    }
    expect(d.tables.passkey_enrolment_codes[0].attempts).toBe(5);
    expect(await lib.verifyEnrolmentCode(d.admin as never, WHO, code!, NOW)).toMatchObject({
      ok: false,
      error: expect.stringContaining("Too many"),
    });
    expect(await lib.hasEnrolmentProof(d.admin as never, WHO, NOW)).toBe(false);
  });

  it("a guess that loses the race for the attempt counter isn't checked", async () => {
    const d = db();
    const code = await lib.issueEnrolmentCode(d.admin as never, WHO, NOW);
    // Another request bumps attempts between this one's read and its update.
    const realFrom = d.admin.from;
    let reads = 0;
    d.admin.from = ((table: string) => {
      const q = realFrom(table) as Record<string, (...a: unknown[]) => unknown>;
      if (table === "passkey_enrolment_codes") {
        const origMaybe = q.maybeSingle;
        q.maybeSingle = async () => {
          const r = (await (origMaybe as () => Promise<{ data: Record<string, unknown> | null }>)());
          // What this request read, before the other one's write lands.
          const snapshot = { ...r, data: r.data ? { ...r.data } : null };
          if (reads++ === 0) d.tables.passkey_enrolment_codes[0].attempts = 1;
          return snapshot;
        };
      }
      return q;
    }) as typeof d.admin.from;
    expect(await lib.verifyEnrolmentCode(d.admin as never, WHO, code!, NOW)).toMatchObject({ ok: false });
    expect(d.tables.passkey_enrolment_codes[0].verified_at).toBeNull();
  });

  it("rejects anything that isn't six digits without spending a guess", async () => {
    const d = db();
    await lib.issueEnrolmentCode(d.admin as never, WHO, NOW);
    expect(await lib.verifyEnrolmentCode(d.admin as never, WHO, "12345", NOW)).toMatchObject({ ok: false });
    expect(d.tables.passkey_enrolment_codes[0].attempts).toBe(0);
  });

  it("spending the proof removes it", async () => {
    const d = db();
    const code = await lib.issueEnrolmentCode(d.admin as never, WHO, NOW);
    await lib.verifyEnrolmentCode(d.admin as never, WHO, code!, NOW);
    await lib.spendEnrolmentProof(d.admin as never, "u_test");
    expect(await lib.hasEnrolmentProof(d.admin as never, WHO, NOW)).toBe(false);
  });
});

describe("POST /api/auth/passkey/enrolment-code/send", () => {
  it("emails a code to the account's confirmed address, not the token's", async () => {
    const d = db([], { email: "owner@account.test" });
    vi.mocked(createAdminClient).mockReturnValue(d.admin as never);
    vi.mocked(requireStaffContext).mockResolvedValue(
      mockStaffContext({ user: { id: "u_test", email: "stale@token.test", fullName: null } }),
    );
    const res = await sendRoute(post("/api/auth/passkey/enrolment-code/send"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ required: true, sentTo: "owner@account.test" });
    const sent = vi.mocked(sendPasskeyEnrolmentCodeEmail).mock.calls[0][0];
    expect(sent.to).toBe("owner@account.test");
    expect(d.tables.passkey_enrolment_codes).toHaveLength(1);
    expect(d.tables.passkey_enrolment_codes[0].code_hash).not.toBe(sent.code);
    expect(enforceRateLimit).toHaveBeenCalledWith("email", "passkey-enrolment:u_test", { scope: "global" });
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "passkey.enrolment_code_sent" }));
  });

  it("refuses a cross-site request before doing anything", async () => {
    const res = await sendRoute(post("/api/auth/passkey/enrolment-code/send", undefined, "https://evil.test"));
    expect(res.status).toBe(403);
    expect(requireStaffContext).not.toHaveBeenCalled();
    expect(sendPasskeyEnrolmentCodeEmail).not.toHaveBeenCalled();
  });

  it("sends nothing when no code is needed (enforcement off)", async () => {
    vi.mocked(isOwnerMfaEnforced).mockResolvedValue(false);
    vi.mocked(createAdminClient).mockReturnValue(db().admin as never);
    const res = await sendRoute(post("/api/auth/passkey/enrolment-code/send"));
    expect(await res.json()).toEqual({ required: false });
    expect(sendPasskeyEnrolmentCodeEmail).not.toHaveBeenCalled();
  });

  it("sends nothing to a user who already has a passkey", async () => {
    vi.mocked(createAdminClient).mockReturnValue(db(["cred_1"]).admin as never);
    const res = await sendRoute(post("/api/auth/passkey/enrolment-code/send"));
    expect(res.status).toBe(400);
    expect(sendPasskeyEnrolmentCodeEmail).not.toHaveBeenCalled();
  });

  it("sends nothing to an unconfirmed address", async () => {
    const d = db([], { confirmed: false });
    vi.mocked(createAdminClient).mockReturnValue(d.admin as never);
    const res = await sendRoute(post("/api/auth/passkey/enrolment-code/send"));
    expect(res.status).toBe(400);
    expect(sendPasskeyEnrolmentCodeEmail).not.toHaveBeenCalled();
    expect(d.tables.passkey_enrolment_codes).toEqual([]);
  });

  it("is rate limited per account", async () => {
    vi.mocked(enforceRateLimit).mockResolvedValueOnce({ ok: false, retryAfter: 600 });
    vi.mocked(createAdminClient).mockReturnValue(db().admin as never);
    const res = await sendRoute(post("/api/auth/passkey/enrolment-code/send"));
    expect(res.status).toBe(429);
    expect(sendPasskeyEnrolmentCodeEmail).not.toHaveBeenCalled();
  });

  it("needs a session id to bind the code to", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ sessionId: null }));
    vi.mocked(createAdminClient).mockReturnValue(db().admin as never);
    expect((await sendRoute(post("/api/auth/passkey/enrolment-code/send"))).status).toBe(401);
    expect(sendPasskeyEnrolmentCodeEmail).not.toHaveBeenCalled();
  });
});

describe("POST /api/auth/passkey/enrolment-code/verify", () => {
  it("accepts the emailed code and records the proof", async () => {
    const d = db();
    vi.mocked(createAdminClient).mockReturnValue(d.admin as never);
    await sendRoute(post("/api/auth/passkey/enrolment-code/send"));
    const { code } = vi.mocked(sendPasskeyEnrolmentCodeEmail).mock.calls[0][0];
    const res = await verifyRoute(post("/api/auth/passkey/enrolment-code/verify", { code }));
    expect(res.status).toBe(200);
    expect(await lib.hasEnrolmentProof(d.admin as never, WHO, Date.now())).toBe(true);
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "passkey.enrolment_code_verified" }));
  });

  it("rejects a wrong code", async () => {
    const d = db();
    vi.mocked(createAdminClient).mockReturnValue(d.admin as never);
    await sendRoute(post("/api/auth/passkey/enrolment-code/send"));
    const { code } = vi.mocked(sendPasskeyEnrolmentCodeEmail).mock.calls[0][0];
    const res = await verifyRoute(post("/api/auth/passkey/enrolment-code/verify", { code: code === "123456" ? "654321" : "123456" }));
    expect(res.status).toBe(400);
    expect(await lib.hasEnrolmentProof(d.admin as never, WHO, Date.now())).toBe(false);
  });

  it("refuses a cross-site request", async () => {
    const res = await verifyRoute(post("/api/auth/passkey/enrolment-code/verify", { code: "123456" }, null));
    expect(res.status).toBe(403);
    expect(requireStaffContext).not.toHaveBeenCalled();
  });
});
