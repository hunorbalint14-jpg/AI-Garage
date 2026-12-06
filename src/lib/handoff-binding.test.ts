import { describe, it, expect, afterEach, vi } from "vitest";
import { handoffBindingCookie, isBoundHandoff, HANDOFF_BIND_COOKIE } from "./handoff-binding";

// AI Scan alert #69: /auth/handoff redeems a link on a plain GET only in the
// browser that asked for it.

afterEach(() => vi.unstubAllEnvs());

describe("handoff binding", () => {
  it("matches only the link it was minted for", () => {
    const { value } = handoffBindingCookie("hash-a");
    expect(isBoundHandoff(value, "hash-a")).toBe(true);
    expect(isBoundHandoff(value, "hash-b")).toBe(false);
    expect(isBoundHandoff(undefined, "hash-a")).toBe(false);
    expect(isBoundHandoff("", "hash-a")).toBe(false);
    expect(isBoundHandoff(value.slice(1), "hash-a")).toBe(false);
  });

  it("never stores the token hash itself", () => {
    const { value } = handoffBindingCookie("hash-a");
    expect(value).not.toContain("hash-a");
    expect(value).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is a short-lived, script-proof cookie shared with the tenant subdomains", () => {
    vi.stubEnv("ROOT_DOMAIN", "ai-garage.test:3000");
    const cookie = handoffBindingCookie("hash-a");
    expect(cookie.name).toBe(HANDOFF_BIND_COOKIE);
    expect(cookie.options).toMatchObject({
      domain: "ai-garage.test",
      path: "/auth/handoff",
      httpOnly: true,
      sameSite: "lax",
      maxAge: 120,
    });
  });
});
