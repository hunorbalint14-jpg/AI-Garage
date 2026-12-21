import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail, renderBrandedEmail, renderPlatformEmail, paragraphsToHtml } from "@/lib/email";
import { garageLabel, garageLocationBlock, type GarageIdentity } from "@/lib/garage-identity";
import { rootHandoffUrl } from "@/lib/staff-tenant-handoff";
import type { TenantContext } from "@/lib/tenant-data";

// Password-reset email, sent through the same Resend path and templates as our
// other account emails instead of Supabase's built-in one:
//
//   - it looks like the rest of our mail, and checks the suppression list;
//   - the Resend message id is logged, so a "never arrived" report is traceable;
//   - the link is a one-time token redeemed at /auth/handoff, so it opens in any
//     browser. Supabase's own link is tied (PKCE) to the browser that asked for
//     it and fails when the email is opened on a phone.
//
// Not a "use server" module: the token is only safe when emailed to the
// account's own address.

export const RESET_LINK_TTL_TEXT = "1 hour";

/** Where the reset was requested from; the emailed link returns there. */
export type ResetPortal = { tenant: TenantContext | null; platformAdmin: boolean };

type CustomerGarage = { fullName: string | null; garage: GarageIdentity };

// The branch to name when the account is one of this garage's customers.
// Null for staff and anyone else: they get the AI Garage email.
async function customerGarage(userId: string, tenant: TenantContext): Promise<CustomerGarage | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("customers")
    .select("full_name, preferred_location_id")
    .eq("organization_id", tenant.organization.id)
    .eq("user_id", userId)
    .maybeSingle();
  const customer = data as { full_name: string | null; preferred_location_id: string | null } | null;
  if (!customer) return null;

  const { data: locRow } = await admin
    .from("locations")
    .select("name, address")
    .eq("id", customer.preferred_location_id ?? tenant.location.id)
    .eq("organization_id", tenant.organization.id)
    .maybeSingle();
  const loc = locRow as { name: string | null; address: string | null } | null;
  return {
    fullName: customer.full_name,
    garage: {
      orgName: tenant.organization.name,
      locationName: loc?.name ?? null,
      address: loc?.address ?? null,
    },
  };
}

/**
 * Email a reset link if the address has an account. Returns nothing on purpose:
 * the caller must not reveal whether the account exists. Failures are logged.
 */
export async function sendPasswordReset(email: string, portal: ResetPortal): Promise<void> {
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
  const tokenHash = data?.properties?.hashed_token;
  const user = data?.user;
  if (error || !tokenHash || !user?.email) {
    // An unknown address is an ordinary outcome, not a fault.
    if (error?.code !== "user_not_found") {
      console.error("[password-reset] could not create link", { message: error?.message ?? "no token returned" });
    }
    return;
  }

  const { tenant, platformAdmin } = portal;
  const subdomain = platformAdmin ? "admin" : (tenant?.organization.slug ?? null);
  const resetUrl = rootHandoffUrl(subdomain, tokenHash, "/reset-password", "recovery");
  const customer = tenant ? await customerGarage(user.id, tenant) : null;

  const label = customer ? garageLabel(customer.garage) : "AI Garage";
  const first = customer?.fullName?.trim().split(/\s+/)[0];
  const body =
    `Hi${first ? ` ${first}` : ""},\n\n` +
    `We received a request to reset the password for your ${label} account. The button below lets you choose a new one.\n\n` +
    `The link expires in ${RESET_LINK_TTL_TEXT} and works once. If you asked more than once, use the newest email.\n\n` +
    `Didn't ask for this? You can ignore this email and your password stays the same.`;
  const content = {
    preheader: `Choose a new password for your ${label} account.`,
    badge: "Password reset",
    heading: "Reset your password",
    bodyHtml: paragraphsToHtml(body),
    cta: { url: resetUrl, label: "Choose a new password" },
  };
  const location = customer ? garageLocationBlock(customer.garage) : null;

  const sent = await sendEmail({
    // The account's own address, never the one typed into the form.
    to: user.email,
    subject: `Reset your ${label} password`,
    text: `${body}\n\nChoose a new password: ${resetUrl}${location ? `\n\n${location}` : ""}`,
    html:
      customer && tenant
        ? renderBrandedEmail({
            ...content,
            brandName: customer.garage.orgName,
            accentColor: tenant.organization.primary_color ?? undefined,
            logoUrl: tenant.organization.logo_url ?? null,
            footerNote: location ?? undefined,
          })
        : renderPlatformEmail(content),
  });
  if (sent.success) console.log("[password-reset] sent", { userId: user.id, messageId: sent.messageId });
  else console.error("[password-reset] email failed", { userId: user.id, error: sent.error });
}
