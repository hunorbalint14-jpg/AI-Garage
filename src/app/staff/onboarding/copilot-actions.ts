"use server";

import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { setupCopilotRefusal } from "@/lib/setup-copilot-access";
import { applyProposal, loadSession, markOnboarded, saveSession, undoProposal } from "@/lib/setup-copilot";
import { applyServiceEdits, cardAsText, describeProposal, type Proposal } from "@/lib/setup-copilot-shared";

// The owner's buttons on setup-copilot cards. Each one re-checks the owner and
// the flag, acts on a proposal from the org's own session, and leaves a note
// the copilot reads at the start of its next turn.

export type CopilotActionResult = { error: string } | { proposals: Proposal[] };

async function withProposal(
  sessionId: string,
  proposalId: string,
  act: (
    p: Proposal,
    deps: { admin: ReturnType<typeof createAdminClient>; ctx: Awaited<ReturnType<typeof requireStaffContext>> },
  ) => Promise<{ error: string } | { next: Proposal; note: string }>,
): Promise<CopilotActionResult> {
  const ctx = await requireStaffContext();
  const refusal = await setupCopilotRefusal(ctx);
  if (refusal) return { error: refusal };

  const admin = createAdminClient();
  const session = await loadSession(admin, ctx.organization.id, sessionId);
  if (!session) return { error: "Setup chat not found." };
  const proposal = session.proposals.find((p) => p.id === proposalId);
  if (!proposal) return { error: "That change isn't in this chat." };

  const out = await act(proposal, { admin, ctx });
  if ("error" in out) return out;

  const proposals = session.proposals.map((p) => (p.id === proposalId ? out.next : p));
  const saved = await saveSession(admin, session, { proposals, pending_notes: [...session.pending_notes, out.note] });
  if ("error" in saved) return saved;
  return { proposals };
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
