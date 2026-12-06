import { NextResponse, type NextRequest } from "next/server";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSameOriginRequest } from "@/lib/same-origin";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { checkPasskeyChange } from "@/lib/webauthn/passkey-change";
import { issueEnrolmentCode } from "@/lib/webauthn/enrolment-code";
import { sendPasskeyEnrolmentCodeEmail } from "@/lib/webauthn/enrolment-code-email";
import { logAudit } from "@/lib/audit";

// Email a one-time code to the signed-in user's own address so they can add
// their first passkey while owner MFA is enforced (AI Scan alert 72). Reached
// before step-up (a user with no passkey can't step up yet), hence
// allowMfaPending; pinned in staff-context-mfa-allowlist.test.ts.
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }
  const ctx = await requireStaffContext({ allowMfaPending: true });
  if (!ctx.sessionId) {
    return NextResponse.json({ error: "Sign in again to continue." }, { status: 401 });
  }
  const who = { userId: ctx.user.id, sessionId: ctx.sessionId };
  const admin = createAdminClient();

  // Only when it's the thing standing in the way: no passkey yet and
  // enforcement on. A user with a passkey steps up with it instead.
  const check = await checkPasskeyChange(admin, who);
  if (check.ok) return NextResponse.json({ required: false });
  if (check.reason !== "enrolment_code") {
    return NextResponse.json({ error: "You already have a passkey. Use it to confirm it's you." }, { status: 400 });
  }

  // Per account, across every IP: each call sends an email.
  const limited = await enforceRateLimit("email", `passkey-enrolment:${ctx.user.id}`, { scope: "global" });
  if (!limited.ok) return NextResponse.json(tooManyAttemptsError(limited.retryAfter), { status: 429 });

  // The address on the account, from Auth, and only once it's confirmed: the
  // code proves access to the inbox the account was confirmed with.
  const { data: authUser } = await admin.auth.admin.getUserById(ctx.user.id);
  const to = authUser?.user?.email;
  if (!to || !authUser.user?.email_confirmed_at) {
    return NextResponse.json({ error: "Your account has no confirmed email address. Ask an owner for help." }, { status: 400 });
  }

  const code = await issueEnrolmentCode(admin, who, Date.now());
  if (!code) {
    return NextResponse.json({ error: "Couldn't create a code. Please try again." }, { status: 500 });
  }
  const sent = await sendPasskeyEnrolmentCodeEmail({ to, code, orgName: ctx.organization.name });
  if (!sent) {
    return NextResponse.json({ error: "Couldn't send the email. Please try again." }, { status: 502 });
  }

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "passkey.enrolment_code_sent",
  });

  return NextResponse.json({ required: true, sentTo: to });
}
