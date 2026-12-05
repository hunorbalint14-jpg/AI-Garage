import { describe, it, expect, vi, beforeEach } from "vitest";

// Exercises how enforceRateLimit builds its keys, with Upstash mocked in as
// configured (rate-limit.test.ts covers the unconfigured, allow-all path).

const headerStore = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (k: string) => headerStore.get(k.toLowerCase()) ?? null }),
}));
vi.mock("@/lib/redis", () => ({ redis: {} }));

const limitCalls: { prefix: string; key: string }[] = [];
let allow = true;
vi.mock("@upstash/ratelimit", () => {
  class Ratelimit {
    static slidingWindow() {
      return {};
    }
    private prefix: string;
    constructor(opts: { prefix: string }) {
      this.prefix = opts.prefix;
    }
    async limit(key: string) {
      limitCalls.push({ prefix: this.prefix, key });
      return { success: allow, reset: Date.now() + 90_000 };
    }
  }
  return { Ratelimit };
});

const { enforceRateLimit } = await import("./rate-limit");

beforeEach(() => {
  headerStore.clear();
  limitCalls.length = 0;
  allow = true;
});

describe("enforceRateLimit keys", () => {
  it("keys the anonymous booking widget on the caller's IP", async () => {
    headerStore.set("x-forwarded-for", "203.0.113.7");
    await enforceRateLimit("booking");
    expect(limitCalls).toEqual([{ prefix: "rl:booking", key: "203.0.113.7" }]);
  });

  // AI Scan alert #37: the per-number SMS cap must hold however many IPs the
  // requests come from.
  it("keys a global bucket on the discriminator alone, the same from any IP", async () => {
    headerStore.set("x-forwarded-for", "203.0.113.7");
    await enforceRateLimit("bookingSms", "447700900123", { scope: "global" });
    headerStore.set("x-forwarded-for", "198.51.100.9");
    await enforceRateLimit("bookingSms", "447700900123", { scope: "global" });
    expect(limitCalls).toEqual([
      { prefix: "rl:bookingSms", key: "global:447700900123" },
      { prefix: "rl:bookingSms", key: "global:447700900123" },
    ]);
  });

  it("refuses a global limit with no discriminator rather than sharing one key", async () => {
    await expect(enforceRateLimit("bookingSms", "", { scope: "global" })).rejects.toThrow(/needs a discriminator/);
  });

  it("returns retryAfter when the bucket is exhausted", async () => {
    allow = false;
    const res = await enforceRateLimit("booking");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.retryAfter).toBeGreaterThanOrEqual(89);
  });

  it("keeps IP+discriminator keys for the existing per-IP buckets", async () => {
    headerStore.set("x-forwarded-for", "203.0.113.7");
    await enforceRateLimit("login", "A@B.test");
    expect(limitCalls).toEqual([{ prefix: "rl:login", key: "203.0.113.7:a@b.test" }]);
  });
});
