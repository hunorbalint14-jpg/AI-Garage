import { describe, it, expect, vi, beforeEach } from "vitest";

const queued: (() => unknown)[] = [];
vi.mock("next/server", () => ({ after: (fn: () => unknown) => queued.push(fn) }));
const headerMap = new Map<string, string>();
vi.mock("next/headers", () => ({ headers: async () => headerMap }));
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: vi.fn(async () => ({ ok: true })),
  tooManyAttemptsError: () => ({ error: "Too many attempts" }),
}));
vi.mock("@/lib/tenant-data", () => ({ getCurrentTenant: vi.fn(async () => null) }));
vi.mock("@/lib/password-reset", () => ({ sendPasswordReset: vi.fn() }));

const { enforceRateLimit } = await import("@/lib/rate-limit");
const { sendPasswordReset } = await import("@/lib/password-reset");
const { requestPasswordReset } = await import("./actions");

beforeEach(() => {
  vi.clearAllMocks();
  queued.length = 0;
  headerMap.clear();
});

describe("requestPasswordReset", () => {
  it("answers before looking the account up, then sends", async () => {
    headerMap.set("x-platform-host", "1");
    expect(await requestPasswordReset("  Owner+Test@Example.com ")).toEqual({ ok: true });
    expect(sendPasswordReset).not.toHaveBeenCalled();
    await queued[0]();
    expect(sendPasswordReset).toHaveBeenCalledWith("owner+test@example.com", { tenant: null, platformAdmin: true });
  });

  it("sends nothing once rate-limited", async () => {
    vi.mocked(enforceRateLimit).mockResolvedValueOnce({ ok: false, retryAfter: 60 });
    expect(await requestPasswordReset("a@example.com")).toEqual({ error: "Too many attempts" });
    expect(queued).toHaveLength(0);
  });

  it("rejects something that isn't an address", async () => {
    expect(await requestPasswordReset("nope")).toEqual({ error: "Enter your email address." });
    expect(enforceRateLimit).not.toHaveBeenCalled();
  });
});
