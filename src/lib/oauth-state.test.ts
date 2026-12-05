import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { OAUTH_BINDING_COOKIE, oauthBindingCookie, signOAuthState, verifyOAuthState } from "./oauth-state";

describe("oauth-state", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sign + verify round-trip returns orgId + userId when finished in the same browser", () => {
    const { state, nonce } = signOAuthState({ orgId: "o_1", userId: "u_2" });
    expect(verifyOAuthState(state, nonce)).toEqual({ ok: true, orgId: "o_1", userId: "u_2" });
  });

  it("rejects expired token (>10min old)", () => {
    const { state, nonce } = signOAuthState({ orgId: "o_1", userId: "u_2" });
    vi.setSystemTime(new Date("2026-06-01T12:11:00Z"));
    expect(verifyOAuthState(state, nonce)).toEqual({ ok: false, reason: "expired" });
  });

  it("rejects token with bad signature", () => {
    const { state, nonce } = signOAuthState({ orgId: "o_1", userId: "u_2" });
    // Replace the entire signature segment with a clearly-wrong value of the
    // right shape, so the comparison runs but fails on content (not on length).
    const [payload] = state.split(".");
    const tampered = `${payload}.${"A".repeat(43)}`;
    const res = verifyOAuthState(tampered, nonce);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(["bad-sig", "malformed"]).toContain(res.reason);
  });

  it("rejects malformed string (no dot)", () => {
    expect(verifyOAuthState("nodothere", "x")).toEqual({ ok: false, reason: "malformed" });
  });

  it("rejects malformed payload (junk base64)", () => {
    // valid-shape sig but payload is not JSON
    const fakePayload = Buffer.from("not-json").toString("base64url");
    const fakeSig = Buffer.from("nope").toString("base64url");
    const res = verifyOAuthState(`${fakePayload}.${fakeSig}`, "x");
    expect(res.ok).toBe(false);
  });

  // AI Scan alert #35: a valid, signed state from one garage's owner must not
  // complete in another person's browser (login CSRF on the connect flow).
  describe("browser binding", () => {
    it("rejects a valid state finished without the initiating browser's cookie", () => {
      const { state } = signOAuthState({ orgId: "o_attacker", userId: "u_attacker" });
      expect(verifyOAuthState(state, undefined)).toEqual({ ok: false, reason: "unbound" });
      expect(verifyOAuthState(state, null)).toEqual({ ok: false, reason: "unbound" });
    });

    it("rejects a valid state finished with a different flow's cookie", () => {
      const attacker = signOAuthState({ orgId: "o_attacker", userId: "u_attacker" });
      const victim = signOAuthState({ orgId: "o_victim", userId: "u_victim" });
      expect(verifyOAuthState(attacker.state, victim.nonce)).toEqual({ ok: false, reason: "unbound" });
    });

    it("issues a fresh unguessable nonce per flow", () => {
      const a = signOAuthState({ orgId: "o_1", userId: "u_1" });
      const b = signOAuthState({ orgId: "o_1", userId: "u_1" });
      expect(a.nonce).toMatch(/^[0-9a-f]{32}$/);
      expect(a.nonce).not.toBe(b.nonce);
    });

    it("sets an httpOnly, Lax cookie on the root domain so the apex callback can read it", () => {
      const cookie = oauthBindingCookie("n1", { NEXT_PUBLIC_ROOT_DOMAIN: "ai-garage.co.uk", NODE_ENV: "production" });
      expect(cookie).toEqual({
        name: OAUTH_BINDING_COOKIE,
        value: "n1",
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/api",
        maxAge: 600,
        domain: "ai-garage.co.uk",
      });
      expect(oauthBindingCookie("n1", { NEXT_PUBLIC_ROOT_DOMAIN: "localtest.me:3000" }).domain).toBe("localtest.me");
      expect(oauthBindingCookie("n1", { NEXT_PUBLIC_ROOT_DOMAIN: "localhost:3000" }).domain).toBeUndefined();
    });
  });
});
