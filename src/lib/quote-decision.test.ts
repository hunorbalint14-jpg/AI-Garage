import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify-garage", () => ({ notifyGarage: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
const { notifyGarage } = await import("@/lib/notify-garage");
const { notifyQuoteDecision, whyNotAdded } = await import("./quote-apply");

const quote = {
  quoteId: "q_1", jobId: "j_1", locationId: "l_1", organizationId: "o_1", decision: "approved" as const,
  total: 120, vehicleReg: "AB12CDE", customerName: "Jo", createdBy: null,
};
const sent = () => vi.mocked(notifyGarage).mock.lastCall![0];
beforeEach(() => vi.clearAllMocks());

describe("notifyQuoteDecision", () => {
  // Issue #794: staff were told the work was on the job when it wasn't.
  it.each([
    [{ jobOpen: true }, "have been added"],
    [{ jobOpen: false }, "no longer open"],
    [{ jobOpen: true, failed: true as const }, "Add them by hand"],
  ])("says what happened to the items: %o", async (applied, words) => {
    await notifyQuoteDecision({ ...quote, notAdded: whyNotAdded(applied) });
    expect(sent().text).toContain(words);
    expect(sent()).toMatchObject({ href: "/staff/jobs/j_1", entityType: "job_quote" });
  });

  it("points a quote with no job at the quote", async () => {
    await notifyQuoteDecision({ ...quote, jobId: null });
    expect(sent()).toMatchObject({ href: "/staff/quotes/q_1", entityType: "standalone_quote" });
    expect(sent().text).toContain("Contact the customer");
  });
});
