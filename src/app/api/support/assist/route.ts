import { AiLimitError } from "@/lib/ai-allowance";
import { NextResponse, type NextRequest } from "next/server";
import { getStaffContext } from "@/lib/staff-context";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { sanitizeHistory } from "@/lib/support-assist";
import { answerAssist } from "@/lib/support-assist-answer";

export const runtime = "nodejs";
// Several model rounds, plus a VAT number check when that is what's changing.
export const maxDuration = 60;

const CANNED_ERROR = "Assist is unavailable right now — you can still raise a ticket.";

export async function POST(request: NextRequest) {
  // requireStaffContext() would redirect() — a 307 into login HTML for a
  // fetch() caller. A JSON 401 is the route-handler equivalent.
  const ctx = await getStaffContext();
  if (!ctx) {
    return NextResponse.json({ error: "Session expired — sign in again." }, { status: 401 });
  }

  const limit = await enforceRateLimit("assist", ctx.user.id);
  if (!limit.ok) {
    return NextResponse.json(tooManyAttemptsError(limit.retryAfter), { status: 429 });
  }

  let body: { question?: unknown; path?: unknown; history?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  const question = typeof body.question === "string" ? body.question.trim() : "";
  const path = typeof body.path === "string" ? body.path.slice(0, 200) : null;
  if (question.length < 1 || question.length > 500) {
    return NextResponse.json({ error: "Ask a question up to 500 characters." }, { status: 400 });
  }
  const history = sanitizeHistory(body.history);

  try {
    return NextResponse.json(await answerAssist(ctx, { question, path, history }));
  } catch (err) {
    if (err instanceof AiLimitError) {
      return NextResponse.json({ error: `${err.message} You can still raise a ticket.` }, { status: 429 });
    }
    console.error("[support-assist] failed", err);
    return NextResponse.json({ error: CANNED_ERROR }, { status: 502 });
  }
}
