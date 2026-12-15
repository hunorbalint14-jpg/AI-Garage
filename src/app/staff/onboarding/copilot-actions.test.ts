import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import type { Proposal } from "@/lib/setup-copilot-shared";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/setup-copilot-access", () => ({ setupCopilotRefusal: vi.fn() }));
vi.mock("@/lib/setup-copilot", () => ({
  loadSession: vi.fn(),
  saveSession: vi.fn(async () => ({ ok: true })),
  applyProposal: vi.fn(),
  undoProposal: vi.fn(),
  markOnboarded: vi.fn(),
}));

const { requireStaffContext } = await import("@/lib/staff-context");
const { setupCopilotRefusal } = await import("@/lib/setup-copilot-access");
const copilot = await import("@/lib/setup-copilot");
const { applyCopilotProposal, undoCopilotProposal, dismissCopilotProposal, skipCopilotSetup } = await import("./copilot-actions");

const proposal = (status: Proposal["status"]): Proposal => ({
  id: "p1",
  kind: "business_details",
  tier: "confirm",
  status,
  payload: { kind: "business_details", value: { vatRegistered: false, vatNumber: null, businessStructure: "sole_trader" } },
  card: { title: "Business and VAT details", lines: [{ label: "Business type", value: "Sole trader" }] },
  createdAt: "2026-12-13T00:00:00Z",
});

function sessionWith(p: Proposal) {
  return {
    id: "s1",
    organization_id: "org-1",
    location_id: "loc-1",
    user_id: "u1",
    messages: [],
    transcript: [],
    proposals: [p],
    pending_notes: [],
    completed_at: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner" }));
  vi.mocked(setupCopilotRefusal).mockResolvedValue(null);
});

describe("copilot card actions", () => {
  it("refuse when the caller may not use the copilot", async () => {
    vi.mocked(setupCopilotRefusal).mockResolvedValue("Only the account owner can run setup.");
    expect(await applyCopilotProposal("s1", "p1")).toEqual({ error: "Only the account owner can run setup." });
    expect(await skipCopilotSetup()).toEqual({ error: "Only the account owner can run setup." });
    expect(copilot.loadSession).not.toHaveBeenCalled();
    expect(copilot.markOnboarded).not.toHaveBeenCalled();
  });

  it("only touch the caller's own org session", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(null);
    expect(await applyCopilotProposal("someone-elses", "p1")).toEqual({ error: "Setup chat not found." });
    expect(vi.mocked(copilot.loadSession).mock.calls[0][1]).toBe(mockStaffContext().organization.id);
  });

  it("apply a pending card as the owner and leave a note for the copilot", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(proposal("pending")));
    vi.mocked(copilot.applyProposal).mockResolvedValue({ before: { vatRegistered: true } });

    const res = await applyCopilotProposal("s1", "p1");

    expect(copilot.applyProposal).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ id: "p1" }), "owner");
    expect(res).toEqual({ proposals: [expect.objectContaining({ id: "p1", status: "applied", before: { vatRegistered: true } })] });
    const saved = vi.mocked(copilot.saveSession).mock.calls[0][2];
    expect(saved.pending_notes?.[0]).toMatch(/^applied Business and VAT details/);
  });

  it("won't apply a card twice", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(proposal("applied")));
    expect(await applyCopilotProposal("s1", "p1")).toEqual({ error: "That change has already been handled." });
    expect(copilot.applyProposal).not.toHaveBeenCalled();
  });

  it("undo only a saved change", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(proposal("pending")));
    expect(await undoCopilotProposal("s1", "p1")).toEqual({ error: "Only a saved change can be undone." });

    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(proposal("applied")));
    vi.mocked(copilot.undoProposal).mockResolvedValue({ ok: true });
    expect(await undoCopilotProposal("s1", "p1")).toEqual({ proposals: [expect.objectContaining({ status: "undone" })] });
  });

  it("dismiss a pending card without writing settings", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(proposal("pending")));
    expect(await dismissCopilotProposal("s1", "p1")).toEqual({ proposals: [expect.objectContaining({ status: "dismissed" })] });
    expect(copilot.applyProposal).not.toHaveBeenCalled();
  });

  it("apply a price list with the owner's typed prices, saving them on the card", async () => {
    const priceList: Proposal = {
      id: "p1",
      kind: "services",
      tier: "confirm",
      status: "pending",
      payload: {
        kind: "services",
        pricesIncludeVat: true,
        items: [
          { name: "Full service", category: "servicing", price: null, durationMinutes: 180, vatTreatment: "standard" },
          { name: "Air-con regas", category: "air conditioning", price: null, durationMinutes: 60, vatTreatment: "standard" },
        ],
      },
      card: { title: "Add 2 services to your price list", lines: [] },
      createdAt: "2026-12-15T00:00:00Z",
    };
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(priceList));
    vi.mocked(copilot.applyProposal).mockResolvedValue({ before: { addedIds: ["svc-1"] } });

    const res = await applyCopilotProposal("s1", "p1", { rows: [{ price: "£185", include: true }, { price: "", include: false }] });

    const applied = vi.mocked(copilot.applyProposal).mock.calls[0][2];
    expect(applied.payload).toMatchObject({ kind: "services", items: [{ name: "Full service", price: 185 }] });
    expect(applied.card.title).toBe("Add 1 service to your price list");
    expect(res).toEqual({ proposals: [expect.objectContaining({ status: "applied", payload: applied.payload })] });
    expect(vi.mocked(copilot.saveSession).mock.calls[0][2].pending_notes?.[0]).toMatch(/Full service £185\.00/);
  });

  it("refuse a price list with a bad typed price without saving anything", async () => {
    const p = proposal("pending");
    const priceList: Proposal = {
      ...p,
      kind: "services",
      payload: { kind: "services", pricesIncludeVat: null, items: [{ name: "MOT test (class 4)", category: "mot", price: null, durationMinutes: 60, vatTreatment: "outside_scope" }] },
    };
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(priceList));
    expect(await applyCopilotProposal("s1", "p1", { rows: [{ price: "fifty", include: true }] })).toMatchObject({ error: /isn't a price/ });
    expect(copilot.applyProposal).not.toHaveBeenCalled();
    expect(copilot.saveSession).not.toHaveBeenCalled();
  });
});
