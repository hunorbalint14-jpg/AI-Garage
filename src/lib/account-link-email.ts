import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail, renderBrandedEmail, renderPlatformEmail, paragraphsToHtml } from "@/lib/email";
import { garageLabel, garageLocationBlock, type GarageIdentity } from "@/lib/garage-identity";
import { rootHandoffUrl, type HandoffOtpType } from "@/lib/staff-tenant-handoff";
import type { TenantContext } from "@/lib/tenant-data";

// Shared by the emails that carry a one-time account link on request: password
// reset (lib/password-reset) and "Email link" sign-in (lib/sign-in-link). They
// go through the same Resend path and templates as our other account emails
// instead of Supabase's built-in ones:
//
//   - they look like the rest of our mail, and check the suppression list;
//   - the Resend message id is logged, so a "never arrived" report is traceable;
//   - the link is a one-time token redeemed at /auth/handoff, so it opens in any
//     browser. Supabase's own link is tied (PKCE) to the browser that asked for
//     it and fails when the email is opened on a phone.
//
// Not a "use server" module: a token is only safe when emailed to the account's
// own address.

export const ACCOUNT_LINK_TTL_TEXT = "1 hour";

/** Where the link was requested from; the emailed link returns there. */
export type LinkPortal = { tenant: TenantContext | null; platformAdmin: boolean };

type CustomerGarage = { fullName: string | null; locationId: string; garage: GarageIdentity };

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

  const locationId = customer.preferred_location_id ?? tenant.location.id;
  const { data: locRow } = await admin
    .from("locations")
    .select("name, address")
    .eq("id", locationId)
    .eq("organization_id", tenant.organization.id)
    .maybeSingle();
  const loc = locRow as { name: string | null; address: string | null } | null;
  return {
    fullName: customer.full_name,
    locationId,
    garage: {
      orgName: tenant.organization.name,
      locationName: loc?.name ?? null,
      address: loc?.address ?? null,
    },
  };
}

export type AccountLinkCopy = {
  subject: string;
  preheader: string;
  badge: string;
  heading: string;
  /** Paragraphs after the greeting. */
  body: string;
  button: string;
};

/** Email a minted link to the account's own address. Failures are logged under `tag`. */
export async function sendAccountLinkEmail(input: {
  tag: string;
  user: { id: string; email: string };
  portal: LinkPortal;
  link: { tokenHash: string; type: HandoffOtpType; next: string; signIn?: boolean };
  copy: (label: string) => AccountLinkCopy;
}): Promise<void> {
  const { tag, user, link } = input;
  const { tenant, platformAdmin } = input.portal;
  const subdomain = platformAdmin ? "admin" : (tenant?.organization.slug ?? null);
  const url = rootHandoffUrl(subdomain, link.tokenHash, link.next, link.type, { signIn: link.signIn });
  const customer = tenant ? await customerGarage(user.id, tenant) : null;

  const copy = input.copy(customer ? garageLabel(customer.garage) : "AI Garage");
  const first = customer?.fullName?.trim().split(/\s+/)[0];
  const body = `Hi${first ? ` ${first}` : ""},\n\n${copy.body}`;
  const content = {
    preheader: copy.preheader,
    badge: copy.badge,
    heading: copy.heading,
    bodyHtml: paragraphsToHtml(body),
    cta: { url, label: copy.button },
  };
  const location = customer ? garageLocationBlock(customer.garage) : null;

  const sent = await sendEmail({
    to: user.email,
    organizationId: customer ? tenant?.organization.id : undefined,
    locationId: customer?.locationId,
    subject: copy.subject,
    text: `${body}\n\n${copy.button}: ${url}${location ? `\n\n${location}` : ""}`,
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
  if (sent.success) console.log(`[${tag}] sent`, { userId: user.id, messageId: sent.messageId });
  else console.error(`[${tag}] email failed`, { userId: user.id, error: sent.error });
}
