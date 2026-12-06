import { NextResponse, type NextRequest } from "next/server";
import { generateRegistrationOptions } from "@simplewebauthn/server";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { setChallenge } from "@/lib/webauthn/challenge";
import { checkPasskeyChange, passkeyChangeRefusal } from "@/lib/webauthn/passkey-change";
import { getRpId, getRpName } from "@/lib/webauthn/config";

export async function POST(_req: NextRequest) {
  const ctx = await requireStaffContext({ allowMfaPending: true });
  const admin = createAdminClient();

  // A second passkey needs a step-up with an existing one (AI Scan alert #43);
  // a first one, while MFA is enforced, the emailed code (alert 72).
  const check = await checkPasskeyChange(admin, { userId: ctx.user.id, sessionId: ctx.sessionId });
  if (!check.ok) {
    return NextResponse.json(passkeyChangeRefusal(check), { status: 403 });
  }

  const { data: existing } = await admin
    .from("webauthn_credentials")
    .select("credential_id, transports")
    .eq("user_id", ctx.user.id);

  const options = await generateRegistrationOptions({
    rpName: getRpName(),
    rpID: getRpId(),
    userName: ctx.user.email ?? ctx.user.id,
    userDisplayName: ctx.user.fullName ?? ctx.user.email ?? "Staff user",
    userID: new TextEncoder().encode(ctx.user.id),
    attestationType: "none",
    excludeCredentials: (existing ?? []).map((c) => ({
      id: c.credential_id,
      transports: (c.transports ?? []) as AuthenticatorTransport[],
    })),
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "preferred",
    },
  });

  await setChallenge(options.challenge, { purpose: "register", userId: ctx.user.id });
  return NextResponse.json(options);
}
