import { createAdminClient } from "@/lib/supabase/admin";
import { ACCOUNT_LINK_TTL_TEXT, sendAccountLinkEmail, type LinkPortal } from "@/lib/account-link-email";

// Password-reset email. Not a "use server" module (see lib/account-link-email).

/**
 * A recovery token for the address, or null if it has no account. Unlike a
 * magic link, minting one never creates an account.
 */
export async function mintRecoveryToken(
  email: string,
  tag: string,
): Promise<{ user: { id: string; email: string }; tokenHash: string } | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
  const tokenHash = data?.properties?.hashed_token;
  const user = data?.user;
  if (error || !tokenHash || !user?.email) {
    // An unknown address is an ordinary outcome, not a fault.
    if (error?.code !== "user_not_found") {
      console.error(`[${tag}] could not create link`, { message: error?.message ?? "no token returned" });
    }
    return null;
  }
  // The account's own address, never the one typed into the form.
  return { user: { id: user.id, email: user.email }, tokenHash };
}

/**
 * Email a reset link if the address has an account. Returns nothing on purpose:
 * the caller must not reveal whether the account exists. Failures are logged.
 */
export async function sendPasswordReset(email: string, portal: LinkPortal): Promise<void> {
  const minted = await mintRecoveryToken(email, "password-reset");
  if (!minted) return;
  await sendAccountLinkEmail({
    tag: "password-reset",
    user: minted.user,
    portal,
    link: { tokenHash: minted.tokenHash, type: "recovery", next: "/reset-password" },
    copy: (label) => ({
      subject: `Reset your ${label} password`,
      preheader: `Choose a new password for your ${label} account.`,
      badge: "Password reset",
      heading: "Reset your password",
      body:
        `We received a request to reset the password for your ${label} account. The button below lets you choose a new one.\n\n` +
        `The link expires in ${ACCOUNT_LINK_TTL_TEXT} and works once. If you asked more than once, use the newest email.\n\n` +
        `Didn't ask for this? You can ignore this email and your password stays the same.`,
      button: "Choose a new password",
    }),
  });
}
