import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { emptyAnswers } from "@/lib/ai-profile-shared";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn(), invalidateStaffLocationCacheForOrg: vi.fn() }));
const update = vi.fn((_fields: Record<string, unknown>) => ({ eq: async () => ({ error: null }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: () => ({ update }) }) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/ai-profile", async () => ({ ...(await import("@/lib/ai-profile-shared")), generateAiBrief: vi.fn(async () => "New brief") }));
vi.mock("@/lib/setup-copilot-access", () => ({ setupCopilotRefusal: vi.fn() }));
vi.mock("@/lib/setup-copilot", () => ({ readAiProfile: vi.fn(), loadOpenSession: vi.fn(), saveSession: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { generateAiBrief } = await import("@/lib/ai-profile");
const { setupCopilotRefusal } = await import("@/lib/setup-copilot-access");
const { readAiProfile, loadOpenSession, saveSession } = await import("@/lib/setup-copilot");
const { loadAiAnswers, saveOnboarding } = await import("./actions");

const stored = { ...emptyAnswers(), services: ["MOT"], neverSay: "Never promise a pass" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner" }));
  vi.mocked(setupCopilotRefusal).mockResolvedValue(null);
  vi.mocked(readAiProfile).mockResolvedValue({ profile: stored, brief: "Old brief" });
  vi.mocked(loadOpenSession).mockResolvedValue(null);
});

describe("AI answers", () => {
  it("are the owner's only", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "admin" }));
    expect(await loadAiAnswers()).toHaveProperty("error");
    expect(await saveOnboarding({ tone: "x" })).toHaveProperty("error");
    expect(update).not.toHaveBeenCalled();
  });

  it("merge the changed answers into the saved ones", async () => {
    const res = await saveOnboarding({ doesNotDo: "No HGV" });
    expect(update.mock.calls[0][0].ai_profile).toEqual({ ...stored, doesNotDo: "No HGV" });
    expect(res).toMatchObject({ brief: "New brief", answers: { services: ["MOT"], doesNotDo: "No HGV" } });
  });

  it("keep the old brief when writing a new one fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(generateAiBrief).mockRejectedValueOnce(new Error("no credit"));
    expect(await saveOnboarding({ doesNotDo: "No HGV" })).toMatchObject({ brief: "Old brief" });
    expect(update.mock.calls[0][0]).not.toHaveProperty("ai_brief");
  });

  it("lift the dashboard gate only when the chat isn't available", async () => {
    await saveOnboarding({});
    expect(update.mock.calls[0][0]).not.toHaveProperty("ai_onboarded_at");
    vi.mocked(setupCopilotRefusal).mockResolvedValue("off");
    await saveOnboarding({});
    expect(update.mock.calls[1][0]).toHaveProperty("ai_onboarded_at");
  });

  it("tell a chat that's under way", async () => {
    const session = { messages: [{ role: "user", content: "hi" }], pending_notes: ["a"] } as never;
    vi.mocked(loadOpenSession).mockResolvedValue(session);
    await saveOnboarding({ tone: "Warm & reassuring" });
    expect(vi.mocked(saveSession).mock.calls[0][2].pending_notes).toEqual(["a", expect.stringMatching(/on the form/)]);
  });
});
