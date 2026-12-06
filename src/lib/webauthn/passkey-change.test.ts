import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #43: adding (or removing) a passkey needed only a signed-in
// session, so someone holding just the password could add their own passkey to
// an account that already had one, or delete the owner's passkeys and enrol a
// "first" one.
//
// Alert 72: the first passkey still needed only a password session. While
// owner MFA is enforced it now needs the code emailed to the account, entered
// in this session.

vi.mock("@/lib/mfa", () => ({ hasVerifiedMfa: vi.fn(), isOwnerMfaEnforced: vi.fn() }));
vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/webauthn/challenge", () => ({
  setChallenge: vi.fn(),
  consumeChallenge: vi.fn().mockResolvedValue("chal"),
}));
vi.mock("@simplewebauthn/server", () => ({
  generateRegistrationOptions: vi.fn(async () => ({ challenge: "chal" })),
  verifyRegistrationResponse: vi.fn(async () => ({
    verified: true,
    registrationInfo: { credential: { id: "cred_new", publicKey: new Uint8Array([1]), counter: 0, transports: [] } },
  })),
}));
vi.mock("@/lib/webauthn/config", () => ({
  getRpId: () => "localtest.me",
  getRpName: () => "Garage",
  isOriginAllowed: () => true,
}));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { hasVerifiedMfa, isOwnerMfaEnforced } = await import("@/lib/mfa");
const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { setChallenge } = await import("@/lib/webauthn/challenge");
const { checkPasskeyChange, passkeyChangeRefusal } = await import("./passkey-change");
const { POST: registerBegin } = await import("@/app/api/auth/passkey/register/begin/route");
const { POST: registerComplete } = await import("@/app/api/auth/passkey/register/complete/route");
const { deletePasskey } = await import("@/app/staff/settings/passkeys-actions");

const WHO = { userId: "u_test", sessionId: "s_test" };
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

function fixture(creds: string[], codes: Record<string, unknown>[] = []) {
  return createTableFake({
    webauthn_credentials: creds.map((id) => ({ id, credential_id: id, user_id: "u_test", transports: [] })),
    passkey_enrolment_codes: codes,
  });
}
const proof = (over: Record<string, unknown> = {}) => ({
  user_id: "u_test",
  session_id: "s_test",
  code_hash: "h",
  expires_at: minutesAgo(-5),
  attempts: 1,
  verified_at: minutesAgo(1),
  ...over,
});

const completeReq = () =>
  new NextRequest("http://smith-motors.localtest.me:3000/api/auth/passkey/register/complete", {
    method: "POST",
    headers: { origin: "http://smith-motors.localtest.me:3000", "content-type": "application/json" },
    body: JSON.stringify({ attestation: {}, deviceName: "Laptop" }),
  });
const beginReq = () => new NextRequest("http://x.test/api/auth/passkey/register/begin", { method: "POST" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
  vi.mocked(isOwnerMfaEnforced).mockResolvedValue(false);
});

describe("checkPasskeyChange", () => {
  it("allows a user's first passkey without a step-up while MFA isn't enforced", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(false);
    expect(await checkPasskeyChange(fixture([]).admin as never, WHO)).toEqual({ ok: true });
  });

  it("requires a step-up once the user has a passkey, for this session", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(false);
    expect(await checkPasskeyChange(fixture(["cred_1"]).admin as never, WHO)).toEqual({ ok: false, reason: "step_up" });
    vi.mocked(hasVerifiedMfa).mockResolvedValue(true);
    expect(await checkPasskeyChange(fixture(["cred_1"]).admin as never, WHO)).toEqual({ ok: true });
    expect(hasVerifiedMfa).toHaveBeenCalledWith("u_test", "s_test");
  });

  it("fails closed when the credentials can't be read", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(true);
    const db = createTableFake({}, { failOn: "webauthn_credentials" });
    expect((await checkPasskeyChange(db.admin as never, WHO)).ok).toBe(false);
  });

  describe("first passkey while MFA is enforced (alert 72)", () => {
    beforeEach(() => vi.mocked(isOwnerMfaEnforced).mockResolvedValue(true));

    it("needs the emailed code", async () => {
      vi.mocked(hasVerifiedMfa).mockResolvedValue(true);
      expect(await checkPasskeyChange(fixture([]).admin as never, WHO)).toEqual({ ok: false, reason: "enrolment_code" });
    });

    it("an unredeemed code isn't enough", async () => {
      const db = fixture([], [proof({ verified_at: null })]);
      expect(await checkPasskeyChange(db.admin as never, WHO)).toEqual({ ok: false, reason: "enrolment_code" });
    });

    it("a code redeemed in this session is", async () => {
      expect(await checkPasskeyChange(fixture([], [proof()]).admin as never, WHO)).toEqual({ ok: true });
    });

    it("a code redeemed in another session isn't", async () => {
      const db = fixture([], [proof({ session_id: "s_other" })]);
      expect(await checkPasskeyChange(db.admin as never, WHO)).toEqual({ ok: false, reason: "enrolment_code" });
    });

    it("a proof older than 15 minutes isn't", async () => {
      const db = fixture([], [proof({ verified_at: minutesAgo(16) })]);
      expect(await checkPasskeyChange(db.admin as never, WHO)).toEqual({ ok: false, reason: "enrolment_code" });
    });

    it("without a session id nothing counts", async () => {
      const db = fixture([], [proof()]);
      expect(await checkPasskeyChange(db.admin as never, { userId: "u_test", sessionId: null })).toEqual({
        ok: false,
        reason: "enrolment_code",
      });
    });
  });

  it("refusals tell the client which prompt to show", () => {
    expect(passkeyChangeRefusal({ ok: false, reason: "step_up" })).toMatchObject({ stepUpRequired: true });
    expect(passkeyChangeRefusal({ ok: false, reason: "enrolment_code" })).toMatchObject({ enrolmentCodeRequired: true });
  });
});

describe("passkey registration routes", () => {
  it("begin: refuses a second passkey without a step-up and issues no challenge", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(false);
    vi.mocked(createAdminClient).mockReturnValue(fixture(["cred_1"]).admin as never);
    const res = await registerBegin(beginReq());
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ stepUpRequired: true });
    expect(setChallenge).not.toHaveBeenCalled();
  });

  it("begin: issues a challenge for a first passkey, and for a second after a step-up", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(false);
    vi.mocked(createAdminClient).mockReturnValue(fixture([]).admin as never);
    expect((await registerBegin(beginReq())).status).toBe(200);

    vi.mocked(hasVerifiedMfa).mockResolvedValue(true);
    vi.mocked(createAdminClient).mockReturnValue(fixture(["cred_1"]).admin as never);
    expect((await registerBegin(beginReq())).status).toBe(200);
    expect(setChallenge).toHaveBeenCalledTimes(2);
  });

  it("begin: enforced, a first passkey without the emailed code gets no challenge", async () => {
    vi.mocked(isOwnerMfaEnforced).mockResolvedValue(true);
    vi.mocked(createAdminClient).mockReturnValue(fixture([]).admin as never);
    const res = await registerBegin(beginReq());
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ enrolmentCodeRequired: true });
    expect(setChallenge).not.toHaveBeenCalled();
  });

  it("begin: enforced, a first passkey with the code entered in this session gets one", async () => {
    vi.mocked(isOwnerMfaEnforced).mockResolvedValue(true);
    vi.mocked(createAdminClient).mockReturnValue(fixture([], [proof()]).admin as never);
    expect((await registerBegin(beginReq())).status).toBe(200);
  });

  it("complete: re-checks, so a challenge from before the check can't add a second passkey", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(false);
    const db = fixture(["cred_1"]);
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    const res = await registerComplete(completeReq());
    expect(res.status).toBe(403);
    expect(db.writes.filter((w) => w.table === "webauthn_credentials")).toEqual([]);
  });

  it("complete: stores a first passkey", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(false);
    const db = fixture([]);
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    expect((await registerComplete(completeReq())).status).toBe(200);
    expect(db.writes).toContainEqual(
      expect.objectContaining({ table: "webauthn_credentials", op: "insert", values: expect.objectContaining({ credential_id: "cred_new" }) }),
    );
  });

  it("complete: enforced, refuses a first passkey without the code and stores nothing", async () => {
    vi.mocked(isOwnerMfaEnforced).mockResolvedValue(true);
    const db = fixture([], [proof({ session_id: "s_other" })]);
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    const res = await registerComplete(completeReq());
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ enrolmentCodeRequired: true });
    expect(db.writes.filter((w) => w.table === "webauthn_credentials")).toEqual([]);
  });

  it("complete: enforced, stores a first passkey with the code and spends the proof", async () => {
    vi.mocked(isOwnerMfaEnforced).mockResolvedValue(true);
    const db = fixture([], [proof()]);
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    expect((await registerComplete(completeReq())).status).toBe(200);
    expect(db.tables.webauthn_credentials).toHaveLength(1);
    expect(db.tables.passkey_enrolment_codes).toEqual([]);
  });
});

describe("deletePasskey", () => {
  it("refuses without a step-up and deletes nothing", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(false);
    const db = fixture(["cred_1", "cred_2"]);
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    expect(await deletePasskey("cred_1")).toMatchObject({ stepUpRequired: true });
    expect(db.tables.webauthn_credentials).toHaveLength(2);
  });

  it("deletes after a step-up", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(true);
    const db = fixture(["cred_1", "cred_2"]);
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    expect(await deletePasskey("cred_1")).toEqual({ success: true });
    expect(db.tables.webauthn_credentials.map((r) => r.credential_id)).toEqual(["cred_2"]);
  });
});
