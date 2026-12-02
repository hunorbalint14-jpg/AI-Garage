import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail, renderBrandedEmail, renderPlatformEmail, paragraphsToHtml } from "@/lib/email";
import { garageLabel, garageLocationBlock, type GarageIdentity } from "@/lib/garage-identity";
import {
  findTenantSlugForUser,
  handoffUrl,
  STAFF_LANDING_PATH,
  type HandoffOtpType,
} from "@/lib/staff-tenant-handoff";

// Email confirmation for self-service accounts (garage signup, customer
// registration). Those accounts are created UNCONFIRMED: Supabase refuses a
// password sign-in until the email is confirmed, so nobody can use an account
// made with an address they don't control (AI Scan alerts #1, #15). The link we
// email is a one-time magic-link token redeemed at /auth/handoff on the
// tenant's subdomain. Verifying a magic link for an unconfirmed user confirms
// the email and signs them in, so one click does both.
//
// Not a "use server" module: minting a token is only safe when the caller
// emails it to the account's own address, never when it's returned.

export const CONFIRM_LINK_TTL_TEXT = "1 hour";

export type EmailLinkToken = { userId: string; tokenHash: string; type: HandoffOtpType };

// One-time email-link token for an EXISTING account. Null on any failure.
// `type` is what Supabase says it issued (properties.verification_type) and
// must be passed to verifyOtp as-is: for an unconfirmed user it may issue a
// signup confirmation rather than a magic link.
export async function mintEmailLinkToken(email: string): Promise<EmailLinkToken | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = data?.properties?.hashed_token;
  const userId = data?.user?.id;
  if (error || !tokenHash || !userId) return null;
  const issued = data?.properties?.verification_type;
  return { userId, tokenHash, type: issued === "signup" ? "signup" : "magiclink" };
}

// Supabase's answer to a correct password on an account whose email hasn't
// been confirmed yet.
export function isEmailNotConfirmed(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "email_not_confirmed" || /email not confirmed/i.test(error.message ?? "");
}

// Send a staff/owner a fresh confirmation link for an expired or lost one.
// Only call it after Supabase reported email_not_confirmed for a sign-in (so
// the caller knew the password); the link still only goes to the account's own
// inbox. Returns whether an email was sent.
export async function resendStaffConfirmation(email: string): Promise<boolean> {
  const token = await mintEmailLinkToken(email);
  if (!token) return false;
  const slug = await findTenantSlugForUser(token.userId);
  if (!slug) return false;
  return sendStaffConfirmationEmail({
    to: email,
    confirmUrl: handoffUrl(slug, token.tokenHash, STAFF_LANDING_PATH, token.type),
  });
}

// Customer confirmation, sent as the garage. Names the branch (client-facing
// comms rule) so a customer of a multi-site org knows who they registered with.
export async function sendCustomerConfirmationEmail(input: {
  to: string;
  fullName: string | null;
  garage: GarageIdentity;
  primaryColor?: string | null;
  logoUrl?: string | null;
  confirmUrl: string;
}): Promise<boolean> {
  const { to, fullName, garage, primaryColor, logoUrl, confirmUrl } = input;
  const first = (fullName ?? "").trim().split(/\s+/)[0] || "there";
  const label = garageLabel(garage);

  const body =
    `Hi ${first},\n\n` +
    `Thanks for registering with ${label}. Confirm your email address to finish creating your account. The button below confirms it and signs you in.\n\n` +
    `The link expires in ${CONFIRM_LINK_TTL_TEXT}. If it has expired, choose "Email link" on the sign-in page to get a new one.\n\n` +
    `Didn't register? You can ignore this email.`;

  const html = renderBrandedEmail({
    brandName: garage.orgName,
    accentColor: primaryColor ?? undefined,
    logoUrl: logoUrl ?? null,
    preheader: `Confirm your email to finish registering with ${label}.`,
    badge: "Confirm your email",
    heading: "Confirm your email",
    bodyHtml: paragraphsToHtml(body),
    cta: { url: confirmUrl, label: "Confirm email & sign in" },
    footerNote: garageLocationBlock(garage),
  });

  const sent = await sendEmail({
    to,
    subject: `Confirm your email for ${label}`,
    text: `${body}\n\nConfirm email & sign in: ${confirmUrl}\n\n${garageLocationBlock(garage)}`,
    html,
  });
  if (!sent.success) console.error("[confirm] customer email failed", { to, error: sent.error });
  return sent.success;
}

// Staff/owner confirmation re-send, sent as AI Garage. The first link rides in
// the signup welcome email (sendOrgWelcomeEmail); this one is for an expired or
// lost link, triggered from the staff sign-in.
export async function sendStaffConfirmationEmail(input: { to: string; confirmUrl: string }): Promise<boolean> {
  const { to, confirmUrl } = input;
  const body =
    `Confirm your email address to sign in to AI Garage. The button below confirms it and signs you in.\n\n` +
    `The link expires in ${CONFIRM_LINK_TTL_TEXT}. If it has expired, sign in with your password again and we'll send a new one.\n\n` +
    `Didn't try to sign in? You can ignore this email.`;

  const html = renderPlatformEmail({
    preheader: "Confirm your email to sign in to AI Garage.",
    badge: "Confirm your email",
    heading: "Confirm your email",
    bodyHtml: paragraphsToHtml(body),
    cta: { url: confirmUrl, label: "Confirm email & sign in" },
  });

  const sent = await sendEmail({
    to,
    subject: "Confirm your email to sign in to AI Garage",
    text: `${body}\n\nConfirm email & sign in: ${confirmUrl}`,
    html,
  });
  if (!sent.success) console.error("[confirm] staff email failed", { to, error: sent.error });
  return sent.success;
}
