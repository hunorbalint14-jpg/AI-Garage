"use server";

import { cookies } from "next/headers";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { setupCopilotRefusal } from "@/lib/setup-copilot-access";
import { applyProposal, loadSession, markOnboarded, saveSession, undoProposal } from "@/lib/setup-copilot";
import { applyServiceEdits, applyInviteEdits, contextForBranch, cardAsText, describeProposal, TEAM_ROLES, type InviteDraft, type Proposal } from "@/lib/setup-copilot-shared";
import { readHandoffState } from "@/lib/setup-copilot";
import { setupReturnCookie } from "@/lib/setup-copilot-return";
import { entitledTo, UPGRADE_MESSAGE } from "@/lib/tenant-plans";
import { startStripeConnect } from "@/app/staff/settings/payments-actions";
import { uploadOrgLogo } from "@/app/staff/settings/logo-actions";
import { inviteStaffMember } from "@/app/staff/staff-members/actions";
import { DEFAULT_PERMISSIONS } from "@/app/staff/staff-members/constants";

// The owner's buttons on copilot cards, in the setup chat and under a support
// answer. Each one re-checks the owner and
// the flag, acts on a proposal from the org's own session, and leaves a note
// the copilot reads at the start of its next turn.

export type CopilotActionResult = { error: string } | { proposals: Proposal[] };
/** A hand-off button: where to send the owner. */
export type HandoffStartResult = { error: string } | { proposals: Proposal[]; url: string };

type Act = (
  p: Proposal,
  deps: {
    admin: ReturnType<typeof createAdminClient>;
    ctx: Awaited<ReturnType<typeof requireStaffContext>>;
    /** A card under a support answer: there's no chat to come back to. */
    support: boolean;
  },
) => Promise<{ error: string } | { next: Proposal; note?: string; url?: string }>;

async function withProposal(sessionId: string, proposalId: string, act: Act): Promise<{ error: string } | { proposals: Proposal[]; url?: string }> {
  const ctx = await requireStaffContext();
  const refusal = await setupCopilotRefusal(ctx);
  if (refusal) return { error: refusal };

  const admin = createAdminClient();
  const session = await loadSession(admin, ctx.organization.id, sessionId);
  if (!session) return { error: "Setup chat not found." };
  const proposal = session.proposals.find((p) => p.id === proposalId);
  if (!proposal) return { error: "That change isn't in this chat." };

  // The card changes the branch it was made for, not whichever one the owner
  // has switched to since.
  const branchCtx = contextForBranch(ctx, session.location_id);
  if (!branchCtx) return { error: "That branch isn't available any more." };

  const out = await act(proposal, { admin, ctx: branchCtx, support: session.purpose === "support" });
  if ("error" in out) return out;

  const proposals = session.proposals.map((p) => (p.id === proposalId ? out.next : p));
  const saved = await saveSession(admin, session, {
    proposals,
    pending_notes: out.note ? [...session.pending_notes, out.note] : session.pending_notes,
  });
  if ("error" in saved) return saved;
  return out.url ? { proposals, url: out.url } : { proposals };
}

/**
 * `edits` is only for price-list cards: the prices the owner typed and the rows
 * they kept ({ rows: [{ price, include }] } in card order). They're validated
 * here and saved as the card's payload, so the card shows what was saved.
 */
export async function applyCopilotProposal(sessionId: string, proposalId: string, edits?: unknown): Promise<CopilotActionResult> {
  return withProposal(sessionId, proposalId, async (original, { admin, ctx }) => {
    if (original.status !== "pending") return { error: "That change has already been handled." };
    let p = original;
    if (p.payload.kind === "services" && edits !== undefined) {
      const edited = applyServiceEdits(p.payload, edits);
      if ("error" in edited) return edited;
      p = { ...p, payload: edited.payload, card: describeProposal(edited.payload) };
    }
    const applied = await applyProposal(admin, ctx, p, "owner");
    if ("error" in applied) return applied;
    return {
      next: { ...p, status: "applied", before: applied.before, error: undefined },
      note: `applied ${cardAsText(p.card)}.`,
    };
  });
}

export async function undoCopilotProposal(sessionId: string, proposalId: string): Promise<CopilotActionResult> {
  return withProposal(sessionId, proposalId, async (p, { admin, ctx }) => {
    if (p.status !== "applied") return { error: "Only a saved change can be undone." };
    const undone = await undoProposal(admin, ctx, p);
    if ("error" in undone) return undone;
    return { next: { ...p, status: "undone" }, note: `undid ${p.card.title} (back to what it was before).` };
  });
}

export async function dismissCopilotProposal(sessionId: string, proposalId: string): Promise<CopilotActionResult> {
  return withProposal(sessionId, proposalId, async (p) => {
    if (p.status !== "pending") return { error: "That change has already been handled." };
    return { next: { ...p, status: "dismissed" }, note: `dismissed the card for ${p.card.title} without applying it.` };
  });
}

// "Skip to dashboard": leave setup now. Lifts the first-login gate without
// closing the chat, so the owner can come back to it from Settings.
export async function skipCopilotSetup(): Promise<{ error: string } | { success: true }> {
  const ctx = await requireStaffContext();
  const refusal = await setupCopilotRefusal(ctx);
  if (refusal) return { error: refusal };
  await markOnboarded(createAdminClient(), ctx);
  return { success: true };
}

// ---------------------------------------------------------------------------
// Hand-offs. The copilot only shows the button; these run on the owner's
// click, through the same actions and routes Settings uses.
// ---------------------------------------------------------------------------

/**
 * Stripe, accounting or import: mark the card as started and return where to
 * send the owner. Stripe and accounting come back to the chat through the
 * return cookie; the import page links back. On return the onboarding page
 * checks what changed (settleReturnedHandoffs).
 */
export async function startCopilotHandoff(sessionId: string, proposalId: string): Promise<HandoffStartResult> {
  const out = await withProposal(sessionId, proposalId, async (p, { admin, ctx, support }) => {
    if (p.payload.kind !== "handoff" || p.status !== "pending") return { error: "That button has already been used." };
    const h = p.payload;
    // From a support answer it's a plain link: the card stays as it is, and
    // Stripe, the sign-in and the import end where they do from Settings.
    const next = (extra: Partial<typeof h>) => (support ? p : { ...p, payload: { ...h, startedAt: new Date().toISOString(), ...extra } });
    const from = support ? "" : "?from=setup";
    switch (h.target) {
      case "stripe": {
        const started = await startStripeConnect();
        if ("error" in started) return started;
        if (!support) (await cookies()).set(setupReturnCookie(ctx.organization.slug));
        return { next: next({}), url: started.url };
      }
      case "accounting": {
        if (!entitledTo(ctx.tenantBilling, "accounting")) return { error: UPGRADE_MESSAGE.accounting };
        // The begin route sets the return cookie for ?from=setup.
        return { next: next({}), url: `/api/${h.provider ?? "xero"}/connect/begin${from}` };
      }
      case "import": {
        const { customers } = await readHandoffState(admin, ctx.organization.id);
        return { next: next({ customersBefore: customers }), url: `/staff/customers/import${from}` };
      }
      case "logo":
        return { error: "Upload the logo on the card." };
    }
  });
  if ("error" in out) return out;
  if (!out.url) return { error: "Couldn't start that." };
  return { proposals: out.proposals, url: out.url };
}

/** The logo card's upload. formData carries "logo", as in Settings. */
export async function uploadCopilotLogo(sessionId: string, proposalId: string, formData: FormData): Promise<CopilotActionResult> {
  return withProposal(sessionId, proposalId, async (p) => {
    if (p.payload.kind !== "handoff" || p.payload.target !== "logo") return { error: "That card isn't for a logo." };
    if (p.status === "dismissed") return { error: "That card was dismissed." };
    const uploaded = await uploadOrgLogo(formData);
    if ("error" in uploaded) return uploaded;
    return { next: { ...p, status: "applied" }, note: "uploaded their logo." };
  });
}

function inviteForm(d: InviteDraft, locationId: string): FormData {
  const fd = new FormData();
  fd.set("email", d.email);
  if (d.name) fd.set("fullName", d.name);
  if (d.role === "admin" || d.role === "accountant") {
    fd.set("scope", "org");
    fd.set("role", d.role);
  } else {
    fd.set("scope", "location");
    fd.set("locationId", locationId);
    fd.set("role", d.role);
    // The role's standard permissions, as the Team page preselects them.
    for (const [k, on] of Object.entries(DEFAULT_PERMISSIONS[d.role] ?? {})) if (on) fd.set(`perm_${k}`, "on");
  }
  return fd;
}

function withInvite(p: Proposal, index: number, draft: InviteDraft): Proposal {
  if (p.payload.kind !== "team_invites") return p;
  const invites = p.payload.invites.map((d, i) => (i === index ? draft : d));
  const payload = { ...p.payload, invites };
  return {
    ...p,
    payload,
    card: describeProposal(payload),
    // Done once nothing is left to send.
    status: invites.every((d) => d.status !== "draft") ? "applied" : "pending",
  };
}

/**
 * Send one drafted invite, after the owner's own click on its Send. `edits`
 * are the row's boxes ({ name, email, role }) so a wrong address or role can be
 * fixed first. Goes through the Team page's invite action.
 */
export async function sendCopilotInvite(sessionId: string, proposalId: string, index: number, edits?: unknown): Promise<CopilotActionResult> {
  return withProposal(sessionId, proposalId, async (p, { ctx }) => {
    if (p.payload.kind !== "team_invites") return { error: "That card isn't for invites." };
    const draft = p.payload.invites[index];
    if (!draft) return { error: "That invite isn't on the card." };
    if (draft.status !== "draft") return { error: "That invite has already been handled." };
    const edited = applyInviteEdits(draft, edits ?? {});
    if ("error" in edited) return edited;
    const res = await inviteStaffMember(inviteForm(edited.draft, ctx.location.id));
    if ("error" in res) {
      // Keep the edits and show why on the row, so they can fix and resend.
      return { next: withInvite(p, index, { ...edited.draft, error: res.error }), note: undefined };
    }
    const sent: InviteDraft = { ...edited.draft, status: "sent", error: undefined };
    return {
      next: withInvite(p, index, sent),
      note: `sent an invite to ${sent.name ? `${sent.name} (${sent.email})` : sent.email} as ${TEAM_ROLES[sent.role]}.`,
    };
  });
}

/** Leave one drafted invite unsent. */
export async function skipCopilotInvite(sessionId: string, proposalId: string, index: number): Promise<CopilotActionResult> {
  return withProposal(sessionId, proposalId, async (p) => {
    if (p.payload.kind !== "team_invites") return { error: "That card isn't for invites." };
    const draft = p.payload.invites[index];
    if (!draft || draft.status !== "draft") return { error: "That invite has already been handled." };
    return { next: withInvite(p, index, { ...draft, status: "skipped", error: undefined }), note: `chose not to invite ${draft.email} for now.` };
  });
}
