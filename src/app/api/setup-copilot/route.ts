import { NextResponse, type NextRequest } from "next/server";
import { getStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { setupCopilotRefusal } from "@/lib/setup-copilot-access";
import { contextForBranch } from "@/lib/setup-copilot-shared";
import { createSession, loadSession, runCopilotTurn } from "@/lib/setup-copilot";

export const runtime = "nodejs";
// A turn can take several model rounds plus a brief generation.
export const maxDuration = 120;

// One setup-copilot chat turn. Body: { sessionId?: string, message?: string, resume?: boolean,
// branchId?: string }. branchId starts the chat for a branch added after setup.
// An empty message is only allowed to open a brand-new session (the copilot
// speaks first), or with resume when the owner is back from a hand-off and
// there's news for the copilot (pending notes). Responds with the session id, the copilot's reply and every
// proposal card, so the client can re-render all of them.
export async function POST(request: NextRequest) {
  // requireStaffContext() would redirect(); a fetch() caller needs JSON.
  const ctx = await getStaffContext();
  if (!ctx) return NextResponse.json({ error: "Session expired — sign in again." }, { status: 401 });
  const refusal = await setupCopilotRefusal(ctx);
  if (refusal) return NextResponse.json({ error: refusal }, { status: 403 });

  const limit = await enforceRateLimit("setupCopilot", ctx.user.id);
  if (!limit.ok) return NextResponse.json(tooManyAttemptsError(limit.retryAfter), { status: 429 });

  let body: { sessionId?: unknown; message?: unknown; resume?: unknown; branchId?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (message.length > 1000) return NextResponse.json({ error: "Keep each message under 1,000 characters." }, { status: 400 });

  const admin = createAdminClient();
  let session;
  if (typeof body.sessionId === "string" && body.sessionId) {
    session = await loadSession(admin, ctx.organization.id, body.sessionId);
    if (!session) return NextResponse.json({ error: "Setup chat not found." }, { status: 404 });
  } else {
    const branchId = typeof body.branchId === "string" && body.branchId ? body.branchId : null;
    const startCtx = branchId ? contextForBranch(ctx, branchId) : ctx;
    if (!startCtx) return NextResponse.json({ error: "That branch isn't available." }, { status: 404 });
    const created = await createSession(admin, startCtx, branchId ? "branch" : "setup");
    if ("error" in created) return NextResponse.json({ error: created.error }, { status: 500 });
    session = created;
  }
  const resuming = body.resume === true && session.pending_notes.length > 0;
  if (!message && session.messages.length > 0 && !resuming) {
    return NextResponse.json({ error: "Type a message first." }, { status: 400 });
  }

  // Work on the branch this chat is about, whichever one is active now.
  const sessionCtx = contextForBranch(ctx, session.location_id);
  if (!sessionCtx) return NextResponse.json({ error: "That branch isn't available any more." }, { status: 404 });
  const turn = await runCopilotTurn(admin, sessionCtx, session, message);
  if ("error" in turn) return NextResponse.json({ error: turn.error, sessionId: session.id }, { status: 502 });

  return NextResponse.json({
    sessionId: turn.session.id,
    reply: turn.reply,
    proposals: turn.session.proposals,
    completed: !!turn.session.completed_at,
  });
}
