import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/notify-garage", () => ({ notifyGarage: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: vi.fn(async () => ({ ok: true })),
  tooManyAttemptsError: () => ({ error: "Too many attempts." }),
}));
const { notifyGarage } = await import("@/lib/notify-garage");
const { enforceRateLimit } = await import("@/lib/rate-limit");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendQuoteQuestion } = await import("./quote-question");

const jo = { full_name: "Jo Bloggs", phone: "07700 900001", email: "jo@example.test" };
const car = { registration: "AB12CDE" };
const row = { id: "q_1", location_id: "l_1", created_by: "u_1", location: { organization_id: "o_1" } };
const has = (quote: object) =>
  vi.mocked(createAdminClient).mockReturnValue(createTableFake({ quotes: [{ ...row, ...quote }] }).admin as never);

beforeEach(() => vi.clearAllMocks());

describe("sendQuoteQuestion", () => {
  it.each([
    ["before any work", { job_id: null, customer: jo, vehicle: car, job: null }, "/staff/quotes/q_1", "standalone_quote"],
    ["for extra work on a job", { job_id: "j_1", customer: null, vehicle: null, job: { customer: jo, vehicle: car } }, "/staff/jobs/j_1", "job_quote"],
  ])("tells the branch who asked, about a quote %s", async (_name, quote, href, entityType) => {
    has(quote);
    expect(await sendQuoteQuestion("q_1", "  Is the brake fluid included? ")).toEqual({ success: true });
    const sent = vi.mocked(notifyGarage).mock.lastCall![0];
    expect(sent).toMatchObject({ to: "branch", userId: "u_1", locationId: "l_1", organizationId: "o_1", href, entityType, kind: "quote.question" });
    expect(sent.subject).toBe("Jo Bloggs has a question about their quote (AB12CDE)");
    expect(sent.text).toContain('"Is the brake fluid included?"');
    expect(sent.text).toContain("07700 900001 or jo@example.test");
  });

  it("sends nothing for an empty question or after too many", async () => {
    has({ job_id: null, customer: jo, vehicle: car, job: null });
    expect(await sendQuoteQuestion("q_1", "   ")).toHaveProperty("error");
    vi.mocked(enforceRateLimit).mockResolvedValueOnce({ ok: false, retryAfter: 60 });
    expect(await sendQuoteQuestion("q_1", "Hello?")).toHaveProperty("error");
    expect(notifyGarage).not.toHaveBeenCalled();
  });
});
