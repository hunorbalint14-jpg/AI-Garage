import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/platform/alerts", () => ({ deliverAlert: vi.fn() }));
vi.mock("@/lib/redis", () => ({ cacheGet: vi.fn(), cacheSet: vi.fn() }));

const Sentry = await import("@sentry/nextjs");
const { deliverAlert } = await import("@/lib/platform/alerts");
const { cacheGet, cacheSet } = await import("@/lib/redis");
const { reportStripeConnectFailure } = await import("./stripe-connect-alert");

const failure = { step: "account create" as const, organizationSlug: "smith-motors", error: new Error("refused by Stripe") };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(cacheGet).mockResolvedValue(null);
});

describe("reportStripeConnectFailure", () => {
  it("sends the garage, step and Stripe's message to ops and Sentry", async () => {
    await reportStripeConnectFailure(failure);
    const sent = vi.mocked(deliverAlert).mock.calls[0][0];
    expect(sent.subject).toContain("smith-motors");
    expect(sent.text).toContain("account create");
    expect(sent.text).toContain("refused by Stripe");
    expect(Sentry.captureException).toHaveBeenCalledWith(failure.error, expect.anything());
    expect(cacheSet).toHaveBeenCalledWith(expect.stringContaining("smith-motors"), 1, 3600);
  });

  it("doesn't repeat the alert within the hour", async () => {
    vi.mocked(cacheGet).mockResolvedValue(1);
    await reportStripeConnectFailure(failure);
    expect(deliverAlert).not.toHaveBeenCalled();
  });

  it("never throws, so the garage still gets its message", async () => {
    vi.mocked(deliverAlert).mockRejectedValue(new Error("mail down"));
    await expect(reportStripeConnectFailure(failure)).resolves.toBeUndefined();
  });
});
