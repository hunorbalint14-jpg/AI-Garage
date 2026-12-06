import { sendEmail, renderPlatformEmail, paragraphsToHtml } from "@/lib/email";

// The email carrying a first-passkey code (AI Scan alert 72). Sent as AI
// Garage: it is about the person's sign-in, not a message from their garage.
// Says plainly what to do if they didn't ask, because a code they didn't ask
// for means someone has their password.
export async function sendPasskeyEnrolmentCodeEmail(input: {
  to: string;
  code: string;
  orgName: string;
}): Promise<boolean> {
  const { to, code, orgName } = input;
  const body =
    `Use this code to set up a passkey for your ${orgName} account on AI Garage. It expires in 10 minutes.\n\n` +
    `Didn't try to set up a passkey? Someone may know your password. Change it now, and don't share this code.`;

  const html = renderPlatformEmail({
    preheader: `Your passkey set-up code is ${code}.`,
    badge: "Passkey set-up",
    heading: "Your set-up code",
    bodyHtml: paragraphsToHtml(body),
    details: [{ label: "Code", value: code }],
  });

  const sent = await sendEmail({
    to,
    subject: `${code} is your AI Garage passkey set-up code`,
    text: `Your passkey set-up code: ${code}\n\n${body}`,
    html,
  });
  if (!sent.success) console.error("[passkey] enrolment code email failed", { error: sent.error });
  return sent.success;
}
