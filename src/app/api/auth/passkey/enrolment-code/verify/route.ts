import { NextResponse, type NextRequest } from "next/server";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSameOriginRequest } from "@/lib/same-origin";
import { verifyEnrolmentCode } from "@/lib/webauthn/enrolment-code";
import { logAudit } from "@/lib/audit";

// Check the emailed first-passkey code (AI Scan alert 72). The right code lets
// this session register one passkey in the next 15 minutes. Guesses are
// capped per code (5), and codes per hour by the send route's rate limit.
// allowMfaPending for the same reason as the send route; pinned in
// staff-context-mfa-allowlist.test.ts.
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }
  const ctx = await requireStaffContext({ allowMfaPending: true });
  const body = (await request.json().catch(() => ({}))) as { code?: unknown };
  const code = typeof body.code === "string" ? body.code : "";

  const admin = createAdminClient();
  const result = await verifyEnrolmentCode(
    admin,
    { userId: ctx.user.id, sessionId: ctx.sessionId },
    code,
    Date.now(),
  );
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "passkey.enrolment_code_verified",
  });
  return NextResponse.json({ verified: true });
}
