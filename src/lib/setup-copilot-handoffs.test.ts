import { describe, expect, it } from "vitest";
import {
  applyInviteEdits,
  describeProposal,
  emailsNotFromOwner,
  parseProposalInput,
  sameCardSlot,
  settleHandoffs,
  UNDOABLE_KINDS,
  type HandoffState,
  type Proposal,
  type ProposalPayload,
} from "./setup-copilot-shared";

const card = (payload: ProposalPayload, status: Proposal["status"] = "pending", id = "p1"): Proposal => ({
  id,
  kind: payload.kind,
  tier: "confirm",
  status,
  payload,
  card: describeProposal(payload),
  createdAt: "2026-12-16T00:00:00Z",
});

const none: HandoffState = { stripe: "none", accounting: null, logo: false, customers: 0 };

describe("setup copilot hand-off cards", () => {
  it("parses branches, dropping repeats and keeping only what was given", () => {
    const out = parseProposalInput("propose_branches", {
      branches: [
        { name: "Oakfield Leeds", address: "1 High St, Leeds" },
        { name: "oakfield leeds", address: null },
        { name: "Oakfield York", address: "" },
      ],
    });
    expect(out).toEqual({
      payload: {
        kind: "branches",
        branches: [
          { name: "Oakfield Leeds", address: "1 High St, Leeds" },
          { name: "Oakfield York", address: null },
        ],
      },
    });
    expect(parseProposalInput("propose_branches", { branches: [{ name: " " }] })).toHaveProperty("error");
  });

  it("drafts invites with a known role and a real-looking address, never sent", () => {
    const out = parseProposalInput("draft_team_invites", {
      invites: [{ name: "Sam", email: " Sam@Example.co.uk ", role: "mechanic" }],
    });
    expect(out).toEqual({
      payload: { kind: "team_invites", invites: [{ name: "Sam", email: "sam@example.co.uk", role: "mechanic", status: "draft" }] },
    });
    expect(parseProposalInput("draft_team_invites", { invites: [{ email: "sam", role: "mechanic" }] })).toHaveProperty("error");
    expect(parseProposalInput("draft_team_invites", { invites: [{ email: "a@b.co", role: "owner" }] })).toHaveProperty("error");
  });

  it("only accepts addresses the owner typed", () => {
    const invites = [{ email: "sam@example.co.uk" }, { email: "jo@example.co.uk" }];
    expect(emailsNotFromOwner(invites, "Sam is sam@example.co.uk, a mechanic. Jo does the desk")).toEqual(["jo@example.co.uk"]);
    expect(emailsNotFromOwner(invites, "SAM@EXAMPLE.CO.UK and jo@example.co.uk")).toEqual([]);
  });

  it("lets the owner fix an invite before sending", () => {
    const draft = { name: "Sam", email: "sam@example.co.uk", role: "mechanic" as const, status: "draft" as const };
    expect(applyInviteEdits(draft, { email: "sam.b@example.co.uk", role: "manager", name: "" })).toEqual({
      draft: { ...draft, email: "sam.b@example.co.uk", role: "manager", name: null },
    });
    expect(applyInviteEdits(draft, { email: "nope" })).toHaveProperty("error");
    expect(applyInviteEdits(draft, { role: "owner" })).toHaveProperty("error");
  });

  it("needs a provider for accounting hand-offs", () => {
    expect(parseProposalInput("offer_handoff", { target: "accounting" })).toHaveProperty("error");
    expect(parseProposalInput("offer_handoff", { target: "accounting", provider: "sage" })).toEqual({
      payload: { kind: "handoff", target: "accounting", provider: "sage" },
    });
    expect(parseProposalInput("offer_handoff", { target: "bank" })).toHaveProperty("error");
  });

  it("never offers Undo for branches, invites or hand-offs", () => {
    for (const k of ["branches", "team_invites", "handoff"] as const) expect(UNDOABLE_KINDS.has(k)).toBe(false);
    expect(UNDOABLE_KINDS.has("opening_hours")).toBe(true);
  });

  it("replaces a waiting card only in the same slot", () => {
    const stripe = card({ kind: "handoff", target: "stripe" });
    const logo = card({ kind: "handoff", target: "logo" });
    const invites = card({ kind: "team_invites", invites: [] });
    expect(sameCardSlot(stripe, card({ kind: "handoff", target: "stripe" }))).toBe(true);
    expect(sameCardSlot(stripe, logo)).toBe(false);
    expect(sameCardSlot(invites, card({ kind: "team_invites", invites: [] }))).toBe(false);
    expect(sameCardSlot(card({ kind: "bays", names: ["Bay 1"] }), card({ kind: "bays", names: ["Bay 2"] }))).toBe(true);
  });
});

describe("settleHandoffs", () => {
  const started = (payload: ProposalPayload) => card(payload);

  it("leaves cards alone when nothing was started", () => {
    const ps = [card({ kind: "handoff", target: "stripe" })];
    expect(settleHandoffs(ps, { ...none, stripe: "connected" })).toEqual({ proposals: ps, notes: [] });
  });

  it("marks Stripe done from the real account state", () => {
    const ps = [started({ kind: "handoff", target: "stripe", startedAt: "t" })];
    const connected = settleHandoffs(ps, { ...none, stripe: "connected" });
    expect(connected.proposals[0].status).toBe("applied");
    expect(connected.notes[0]).toContain("card payments are switched on");

    const checking = settleHandoffs(ps, { ...none, stripe: "submitted" });
    expect(checking.proposals[0].status).toBe("applied");
    expect(checking.notes[0]).toContain("still checking");

    const unfinished = settleHandoffs(ps, { ...none, stripe: "started" });
    expect(unfinished.proposals[0].status).toBe("pending");
    expect(unfinished.proposals[0].payload).toEqual({ kind: "handoff", target: "stripe" });
    expect(unfinished.notes[0]).toContain("without finishing");
  });

  it("checks the accounting connection, and explains a failed sign-in", () => {
    const ps = [started({ kind: "handoff", target: "accounting", provider: "xero", startedAt: "t" })];
    const ok = settleHandoffs(ps, { ...none, accounting: "xero" });
    expect(ok.proposals[0].status).toBe("applied");
    expect(ok.notes).toEqual(["connected Xero."]);

    const failed = settleHandoffs(ps, none, "no-tenants");
    expect(failed.proposals[0].status).toBe("pending");
    expect(failed.notes[0]).toContain("no organisation to connect");
    // An unknown code says nothing extra.
    expect(settleHandoffs(ps, none, "weird").notes[0]).toBe(
      "came back from Xero without connecting it. They can try again from the card, or later from Settings > Integrations.",
    );
  });

  it("counts imported customers against the count when the import opened", () => {
    const ps = [started({ kind: "handoff", target: "import", startedAt: "t", customersBefore: 3 })];
    const done = settleHandoffs(ps, { ...none, customers: 45 });
    expect(done.proposals[0].status).toBe("applied");
    expect(done.notes[0]).toContain("42 added");
    expect(settleHandoffs(ps, { ...none, customers: 3 }).proposals[0].status).toBe("pending");
  });
});
