import { ACCOUNT_LINK_TTL_TEXT, sendAccountLinkEmail, type LinkPortal } from "@/lib/account-link-email";
import { mintEmailLinkToken } from "@/lib/email-confirmation";
import { mintRecoveryToken } from "@/lib/password-reset";

// "Email link" sign-in. Not a "use server" module (see lib/account-link-email).

/**
 * Email a sign-in link if the address has an account. Returns nothing on
 * purpose: the caller must not reveal whether the account exists.
 */
export async function sendSignInLink(email: string, portal: LinkPortal): Promise<void> {
  // Minting a magic link CREATES an account for an unknown address, and an
  // "Email link" must never do that (AI Scan alert #65). Minting a recovery
  // token fails for one instead, so it is the existence check; the magic link
  // then replaces that token.
  const known = await mintRecoveryToken(email, "sign-in-link");
  if (!known) return;
  const token = await mintEmailLinkToken(known.user.email);
  if (!token) {
    console.error("[sign-in-link] could not create link", { userId: known.user.id });
    return;
  }
  await sendAccountLinkEmail({
    tag: "sign-in-link",
    user: known.user,
    portal,
    link: { tokenHash: token.tokenHash, type: token.type, next: "/dashboard", signIn: true },
    copy: (label) => ({
      subject: `Sign in to ${label}`,
      preheader: `Your one-time sign-in link for ${label}.`,
      badge: "Sign in",
      heading: "Your sign-in link",
      body:
        `Here is the link you asked for. The button below signs you in to ${label}.\n\n` +
        `The link expires in ${ACCOUNT_LINK_TTL_TEXT} and works once. If you asked more than once, use the newest email.\n\n` +
        `Didn't ask for this? You can ignore this email. Nobody can sign in without the link.`,
      button: "Sign in",
    }),
  });
}
