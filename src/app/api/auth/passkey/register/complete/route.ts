import { NextResponse, type NextRequest } from "next/server";
import { verifyRegistrationResponse } from "@simplewebauthn/server";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { consumeChallenge } from "@/lib/webauthn/challenge";
import { checkPasskeyChange, passkeyChangeRefusal } from "@/lib/webauthn/passkey-change";
import { spendEnrolmentProof } from "@/lib/webauthn/enrolment-code";
import { getRpId, isOriginAllowed } from "@/lib/webauthn/config";
import { logAudit } from "@/lib/audit";

export async function POST(req: NextRequest) {
  const ctx = await requireStaffContext({ allowMfaPending: true });
  const body = await req.json();
  const deviceName: string | null = body.deviceName ?? null;

  // Single use: removed as it is read (AI Scan alert #30).
  const challenge = await consumeChallenge({ purpose: "register", userId: ctx.user.id });
  if (!challenge) {
    return NextResponse.json({ error: "Challenge missing or expired." }, { status: 400 });
  }

  const origin = req.headers.get("origin") ?? "";
  if (!isOriginAllowed(origin)) {
    return NextResponse.json({ error: "Origin not allowed." }, { status: 400 });
  }

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: body.attestation,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: getRpId(),
    });
  } catch (e) {
    return NextResponse.json({ error: `Verification failed: ${(e as Error).message}` }, { status: 400 });
  }

  if (!verification.verified || !verification.registrationInfo) {
    return NextResponse.json({ error: "Verification not successful." }, { status: 400 });
  }

  const { credential } = verification.registrationInfo;
  const admin = createAdminClient();

  // Checked again here: begin's check does not bind this request.
  // A second passkey needs a step-up with an existing one (AI Scan alert #43);
  // a first one, while MFA is enforced, the emailed code (alert 72).
  const check = await checkPasskeyChange(admin, { userId: ctx.user.id, sessionId: ctx.sessionId });
  if (!check.ok) {
    return NextResponse.json(passkeyChangeRefusal(check), { status: 403 });
  }

  const { error } = await admin.from("webauthn_credentials").insert({
    user_id: ctx.user.id,
    credential_id: credential.id,
    public_key: Buffer.from(credential.publicKey).toString("base64"),
    counter: credential.counter,
    transports: credential.transports ?? null,
    device_name: deviceName,
  });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  // An emailed-code proof is good for one passkey.
  await spendEnrolmentProof(admin, ctx.user.id);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "passkey.register",
    entityType: "webauthn_credential",
    entityId: credential.id,
    metadata: { device_name: deviceName, transports: credential.transports ?? null },
  });

  return NextResponse.json({ success: true });
}
