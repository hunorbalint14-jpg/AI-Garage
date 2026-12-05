import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #30: the expected WebAuthn challenge lived only in an unsigned
// cookie and was never consumed server-side, so a captured assertion could be
// replayed by putting its challenge back in the cookie.

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { setChallenge, consumeChallenge } = await import("./challenge");

let db: ReturnType<typeof createTableFake>;
beforeEach(() => {
  jar.clear();
  db = createTableFake({ webauthn_challenges: [] });
  // Real rows get a uuid primary key; the fake's generated ids don't look like one.
  let n = 0;
  const from = db.admin.from;
  db.admin.from = ((table: string) => {
    const chain = from(table) as Record<string, (...a: unknown[]) => unknown>;
    const insert = chain.insert;
    chain.insert = (v: unknown) =>
      insert({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, ...(v as object) });
    return chain;
  }) as typeof from;
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

const cookieValue = () => jar.get("webauthn_challenge");

describe("WebAuthn challenges", () => {
  it("stores the challenge server-side and keeps only the row id in the cookie", async () => {
    await setChallenge("chal-1", { purpose: "login" });
    expect(cookieValue()).toMatch(/^[0-9a-f-]{36}$/);
    expect(cookieValue()).not.toContain("chal-1");
    expect(db.tables.webauthn_challenges).toEqual([
      expect.objectContaining({ challenge: "chal-1", purpose: "login", user_id: null }),
    ]);
  });

  it("returns the challenge once; replaying the same cookie gets nothing", async () => {
    await setChallenge("chal-1", { purpose: "login" });
    const id = cookieValue()!;
    expect(await consumeChallenge({ purpose: "login" })).toBe("chal-1");
    expect(cookieValue()).toBeUndefined();
    expect(db.tables.webauthn_challenges).toEqual([]);

    jar.set("webauthn_challenge", id); // attacker puts the old cookie back
    expect(await consumeChallenge({ purpose: "login" })).toBeNull();
  });

  it("refuses a challenge issued for another flow, even to the same user", async () => {
    await setChallenge("chal-1", { purpose: "register", userId: "u_1" });
    expect(await consumeChallenge({ purpose: "stepup", userId: "u_1" })).toBeNull();
  });

  it("refuses a login challenge where a signed-in user's step-up is expected", async () => {
    await setChallenge("chal-1", { purpose: "login" });
    expect(await consumeChallenge({ purpose: "stepup", userId: "u_1" })).toBeNull();
  });

  it("refuses a challenge issued to another user", async () => {
    await setChallenge("chal-1", { purpose: "stepup", userId: "u_victim" });
    expect(await consumeChallenge({ purpose: "stepup", userId: "u_attacker" })).toBeNull();
  });

  it("refuses an expired challenge whatever the cookie says", async () => {
    await setChallenge("chal-1", { purpose: "register", userId: "u_1" });
    db.tables.webauthn_challenges[0].expires_at = new Date(Date.now() - 1000).toISOString();
    expect(await consumeChallenge({ purpose: "register", userId: "u_1" })).toBeNull();
  });

  it("ignores a cookie that is not a row id without querying", async () => {
    jar.set("webauthn_challenge", "chal-from-an-old-cookie");
    const from = vi.spyOn(db.admin, "from");
    expect(await consumeChallenge({ purpose: "login" })).toBeNull();
    expect(from).not.toHaveBeenCalled();
  });

  it("prunes expired rows when issuing a new challenge", async () => {
    db.tables.webauthn_challenges.push({
      id: "old",
      challenge: "stale",
      purpose: "login",
      user_id: null,
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    });
    await setChallenge("chal-2", { purpose: "login" });
    expect(db.tables.webauthn_challenges.map((r) => r.challenge)).toEqual(["chal-2"]);
  });
});
