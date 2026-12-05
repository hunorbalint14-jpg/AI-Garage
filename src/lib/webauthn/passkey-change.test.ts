import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #43: adding (or removing) a passkey needed only a signed-in
// session, so someone holding just the password could add their own passkey to
// an account that already had one, or delete the owner's passkeys and enrol a
// "first" one.

vi.mock("@/lib/mfa", () => ({ hasVerifiedMfa: vi.fn() }));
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

const { hasVerifiedMfa } = await import("@/lib/mfa");
const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { setChallenge } = await import("@/lib/webauthn/challenge");
const { mayChangePasskeys } = await import("./passkey-change");
const { POST: registerBegin } = await import("@/app/api/auth/passkey/register/begin/route");
const { POST: registerComplete } = await import("@/app/api/auth/passkey/register/complete/route");
const { deletePasskey } = await import("@/app/staff/settings/passkeys-actions");

function fixture(creds: string[]) {
  return createTableFake({
    webauthn_credentials: creds.map((id) => ({ id, credential_id: id, user_id: "u_test", transports: [] })),
  });
}

const completeReq = () =>
  new NextRequest("http://smith-motors.localtest.me:3000/api/auth/passkey/register/complete", {
    method: "POST",
    headers: { origin: "http://smith-motors.localtest.me:3000", "content-type": "application/json" },
    body: JSON.stringify({ attestation: {}, deviceName: "Laptop" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
});

describe("mayChangePasskeys", () => {
  it("allows a user's first passkey without a step-up", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(false);
    expect(await mayChangePasskeys(fixture([]).admin as never, "u_test")).toBe(true);
  });

  it("requires a step-up once the user has a passkey", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(false);
    expect(await mayChangePasskeys(fixture(["cred_1"]).admin as never, "u_test")).toBe(false);
    vi.mocked(hasVerifiedMfa).mockResolvedValue(true);
    expect(await mayChangePasskeys(fixture(["cred_1"]).admin as never, "u_test")).toBe(true);
  });

  it("fails closed when the credentials can't be read", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(true);
    const db = createTableFake({}, { failOn: "webauthn_credentials" });
    expect(await mayChangePasskeys(db.admin as never, "u_test")).toBe(false);
  });
});

describe("passkey registration routes", () => {
  it("begin: refuses a second passkey without a step-up and issues no challenge", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(false);
    vi.mocked(createAdminClient).mockReturnValue(fixture(["cred_1"]).admin as never);
    const res = await registerBegin(new NextRequest("http://x.test/api/auth/passkey/register/begin", { method: "POST" }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ stepUpRequired: true });
    expect(setChallenge).not.toHaveBeenCalled();
  });

  it("begin: issues a challenge for a first passkey, and for a second after a step-up", async () => {
    vi.mocked(hasVerifiedMfa).mockResolvedValue(false);
    vi.mocked(createAdminClient).mockReturnValue(fixture([]).admin as never);
    expect((await registerBegin(new NextRequest("http://x.test/a", { method: "POST" }))).status).toBe(200);

    vi.mocked(hasVerifiedMfa).mockResolvedValue(true);
    vi.mocked(createAdminClient).mockReturnValue(fixture(["cred_1"]).admin as never);
    expect((await registerBegin(new NextRequest("http://x.test/a", { method: "POST" }))).status).toBe(200);
    expect(setChallenge).toHaveBeenCalledTimes(2);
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
