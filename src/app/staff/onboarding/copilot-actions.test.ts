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
  readHandoffState: vi.fn(async () => ({ stripe: "none", accounting: null, logo: false, customers: 7 })),
}));
const cookieJar = { set: vi.fn() };
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => cookieJar) }));
vi.mock("@/app/staff/settings/payments-actions", () => ({ startStripeConnect: vi.fn() }));
vi.mock("@/app/staff/settings/logo-actions", () => ({ uploadOrgLogo: vi.fn() }));
vi.mock("@/app/staff/staff-members/actions", () => ({ inviteStaffMember: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { setupCopilotRefusal } = await import("@/lib/setup-copilot-access");
const copilot = await import("@/lib/setup-copilot");
const { startStripeConnect } = await import("@/app/staff/settings/payments-actions");
const { uploadOrgLogo } = await import("@/app/staff/settings/logo-actions");
const { inviteStaffMember } = await import("@/app/staff/staff-members/actions");
const {
  applyCopilotProposal,
  undoCopilotProposal,
  dismissCopilotProposal,
  skipCopilotSetup,
  startCopilotHandoff,
  uploadCopilotLogo,
  sendCopilotInvite,
  skipCopilotInvite,
} = await import("./copilot-actions");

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
    location_id: mockStaffContext().location.id,
    purpose: "setup" as const,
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

  it("change the card's own branch after the owner switches to another", async () => {
    const other = { id: "l_other", slug: "other", name: "Other", live_at: null };
    const base = mockStaffContext();
    vi.mocked(requireStaffContext).mockResolvedValue({ ...base, location: other, activeLocation: other, accessibleLocations: [...base.accessibleLocations, other] });
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(proposal("pending")));
    vi.mocked(copilot.applyProposal).mockResolvedValue({ before: null });

    await applyCopilotProposal("s1", "p1");

    expect(vi.mocked(copilot.applyProposal).mock.calls[0][1].location.id).toBe(base.location.id);
  });

  it("refuse a card for a branch the owner can't reach any more", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue({ ...sessionWith(proposal("pending")), location_id: "l_gone" });
    expect(await applyCopilotProposal("s1", "p1")).toEqual({ error: "That branch isn't available any more." });
    expect(copilot.applyProposal).not.toHaveBeenCalled();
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

const handoff = (payload: Extract<Proposal["payload"], { kind: "handoff" }>): Proposal => ({
  ...proposal("pending"),
  kind: "handoff",
  payload,
  card: { title: "Hand-off", lines: [] },
});

const invites = (): Proposal => ({
  ...proposal("pending"),
  kind: "team_invites",
  payload: {
    kind: "team_invites",
    invites: [
      { name: "Sam", email: "sam@example.co.uk", role: "mechanic", status: "draft" },
      { name: null, email: "acc@example.co.uk", role: "accountant", status: "draft" },
    ],
  },
  card: { title: "Invite 2 people", lines: [] },
});

describe("copilot hand-offs", () => {
  it("starts Stripe through the Settings action and marks the way back to the chat", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(handoff({ kind: "handoff", target: "stripe" })));
    vi.mocked(startStripeConnect).mockResolvedValue({ url: "https://connect.stripe.com/setup/abc" });

    const res = await startCopilotHandoff("s1", "p1");

    expect(res).toMatchObject({ url: "https://connect.stripe.com/setup/abc" });
    expect(cookieJar.set).toHaveBeenCalledWith(expect.objectContaining({ name: "ai_setup_return", value: "test-garage" }));
    const saved = vi.mocked(copilot.saveSession).mock.calls[0][2];
    expect(saved.proposals?.[0].payload).toMatchObject({ target: "stripe", startedAt: expect.any(String) });
    expect(saved.proposals?.[0].status).toBe("pending");
  });

  it("from a support answer, opens Stripe and accounting the way Settings does", async () => {
    const support = (p: Proposal) => ({ ...sessionWith(p), purpose: "support" as const });
    vi.mocked(copilot.loadSession).mockResolvedValue(support(handoff({ kind: "handoff", target: "stripe" })));
    vi.mocked(startStripeConnect).mockResolvedValue({ url: "https://connect.stripe.com/setup/abc" });
    expect(await startCopilotHandoff("s1", "p1")).toMatchObject({ url: "https://connect.stripe.com/setup/abc" });
    expect(cookieJar.set).not.toHaveBeenCalled();
    expect(vi.mocked(copilot.saveSession).mock.calls[0][2].proposals?.[0].payload).not.toHaveProperty("startedAt");

    vi.mocked(copilot.loadSession).mockResolvedValue(support(handoff({ kind: "handoff", target: "accounting", provider: "xero" })));
    expect(await startCopilotHandoff("s1", "p1")).toMatchObject({ url: "/api/xero/connect/begin" });
  });

  it("doesn't mark Stripe started when Stripe refuses", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(handoff({ kind: "handoff", target: "stripe" })));
    vi.mocked(startStripeConnect).mockResolvedValue({ error: "Stripe account create failed." });
    expect(await startCopilotHandoff("s1", "p1")).toEqual({ error: "Stripe account create failed." });
    expect(copilot.saveSession).not.toHaveBeenCalled();
    expect(cookieJar.set).not.toHaveBeenCalled();
  });

  it("sends accounting through the begin route, only on a plan that includes it", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(handoff({ kind: "handoff", target: "accounting", provider: "quickbooks" })));
    expect(await startCopilotHandoff("s1", "p1")).toMatchObject({ url: "/api/quickbooks/connect/begin?from=setup" });

    vi.clearAllMocks();
    vi.mocked(requireStaffContext).mockResolvedValue(
      mockStaffContext({ tenantBilling: { tenant_plan: "starter", tenant_subscription_status: "active", tenant_current_period_end: null, tenant_trial_end: null } }),
    );
    vi.mocked(setupCopilotRefusal).mockResolvedValue(null);
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(handoff({ kind: "handoff", target: "accounting", provider: "xero" })));
    expect(await startCopilotHandoff("s1", "p1")).toMatchObject({ error: /Pro feature/ });
  });

  it("remembers the customer count when the import opens", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(handoff({ kind: "handoff", target: "import" })));
    expect(await startCopilotHandoff("s1", "p1")).toMatchObject({ url: "/staff/customers/import?from=setup" });
    expect(vi.mocked(copilot.saveSession).mock.calls[0][2].proposals?.[0].payload).toMatchObject({ customersBefore: 7 });
  });

  it("uploads the logo through the Settings action", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(handoff({ kind: "handoff", target: "logo" })));
    vi.mocked(uploadOrgLogo).mockResolvedValue({ success: true, url: "https://x/logo.png" });
    const fd = new FormData();
    const res = await uploadCopilotLogo("s1", "p1", fd);
    expect(uploadOrgLogo).toHaveBeenCalledWith(fd);
    expect(res).toEqual({ proposals: [expect.objectContaining({ status: "applied" })] });
    expect(vi.mocked(copilot.saveSession).mock.calls[0][2].pending_notes).toEqual(["uploaded their logo."]);
  });
});

describe("copilot team invites", () => {
  it("sends one invite only, with the owner's edits and the role's permissions", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(invites()));
    vi.mocked(inviteStaffMember).mockResolvedValue({ success: true, notice: "ok" });

    const res = await sendCopilotInvite("s1", "p1", 0, { name: "Sam B", email: "samb@example.co.uk", role: "mechanic" });

    expect(inviteStaffMember).toHaveBeenCalledTimes(1);
    const fd = vi.mocked(inviteStaffMember).mock.calls[0][0];
    expect(fd.get("email")).toBe("samb@example.co.uk");
    expect(fd.get("scope")).toBe("location");
    expect(fd.get("locationId")).toBe("l_test");
    expect(fd.get("perm_bookings")).toBe("on");
    expect(fd.get("perm_staff_manage")).toBeNull();
    expect(res).toMatchObject({ proposals: [{ status: "pending", payload: { invites: [{ status: "sent", email: "samb@example.co.uk" }, { status: "draft" }] } }] });
    expect(vi.mocked(copilot.saveSession).mock.calls[0][2].pending_notes?.[0]).toBe("sent an invite to Sam B (samb@example.co.uk) as Technician.");
  });

  it("invites an accountant at organisation level, and the card is done once every row is handled", async () => {
    const p = invites();
    if (p.payload.kind === "team_invites") p.payload.invites[0].status = "skipped";
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(p));
    vi.mocked(inviteStaffMember).mockResolvedValue({ success: true, notice: "ok" });

    const res = await sendCopilotInvite("s1", "p1", 1);

    const fd = vi.mocked(inviteStaffMember).mock.calls[0][0];
    expect(fd.get("scope")).toBe("org");
    expect(fd.get("role")).toBe("accountant");
    expect(res).toMatchObject({ proposals: [{ status: "applied" }] });
  });

  it("keeps a failed invite as a draft with the reason", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(invites()));
    vi.mocked(inviteStaffMember).mockResolvedValue({ error: "This person owns the organisation." });
    const res = await sendCopilotInvite("s1", "p1", 0);
    expect(res).toMatchObject({ proposals: [{ payload: { invites: [{ status: "draft", error: "This person owns the organisation." }, {}] } }] });
  });

  it("won't send a bad address, a handled row or a row that isn't there", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(invites()));
    expect(await sendCopilotInvite("s1", "p1", 0, { email: "sam" })).toMatchObject({ error: /doesn't look right/ });
    expect(await sendCopilotInvite("s1", "p1", 5)).toMatchObject({ error: /isn't on the card/ });
    const p = invites();
    if (p.payload.kind === "team_invites") p.payload.invites[0].status = "sent";
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(p));
    expect(await sendCopilotInvite("s1", "p1", 0)).toMatchObject({ error: /already been handled/ });
    expect(inviteStaffMember).not.toHaveBeenCalled();
  });

  it("skips a row without emailing", async () => {
    vi.mocked(copilot.loadSession).mockResolvedValue(sessionWith(invites()));
    const res = await skipCopilotInvite("s1", "p1", 0);
    expect(res).toMatchObject({ proposals: [{ payload: { invites: [{ status: "skipped" }, { status: "draft" }] } }] });
    expect(inviteStaffMember).not.toHaveBeenCalled();
  });
});
