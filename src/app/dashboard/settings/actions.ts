"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { getPortalContext } from "@/lib/portal-auth";
import { logAudit } from "@/lib/audit";
import { parseChannel } from "@/lib/preferred-channel";

export type PrefsResult = { error: string } | { success: true };

// Customer-managed marketing contact preferences. Mirrors the staff-side
// updateConsent() in customers/[id]/gdpr-actions.ts (same columns + audit
// action), but authorised by the portal session instead of staff permissions.
// Marketing consent never affects transactional messages (MOT/service
// reminders, invoices, quote responses); the channel says how reminders go.
export async function updateContactPreferences(
  emailConsent: boolean,
  smsConsent: boolean,
  reminderChannel: string,
): Promise<PrefsResult> {
  const { user, location, customer } = await getPortalContext();
  if (!customer) return { error: "We couldn't find your account." };

  const admin = createAdminClient();
  const { error } = await admin
    .from("customers")
    .update({
      marketing_email_consent: emailConsent,
      marketing_sms_consent: smsConsent,
      preferred_channel: parseChannel(reminderChannel),
      consent_updated_at: new Date().toISOString(),
    })
    .eq("id", customer.id);

  if (error) return { error: error.message };

  await logAudit({
    organizationId: location.organization.id,
    actorUserId: user.id,
    actorEmail: user.email ?? null,
    action: "customer.consent_update",
    entityType: "customer",
    entityId: customer.id,
    metadata: { email_consent: emailConsent, sms_consent: smsConsent, preferred_channel: parseChannel(reminderChannel), via: "portal" },
  });

  return { success: true };
}

// Customer picks their home/preferred branch (customers.preferred_location_id).
// Authorised by the portal session; the chosen branch must belong to their org.
export async function updateHomeGarage(locationId: string): Promise<PrefsResult> {
  const { user, location, customer } = await getPortalContext();
  if (!customer) return { error: "We couldn't find your account." };
  const orgId = location.organization.id;

  const admin = createAdminClient();
  const { data: loc } = await admin
    .from("locations")
    .select("id")
    .eq("id", locationId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!loc) return { error: "That branch isn't available." };

  const { error } = await admin
    .from("customers")
    .update({ preferred_location_id: locationId })
    .eq("id", customer.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: orgId,
    actorUserId: user.id,
    actorEmail: user.email ?? null,
    action: "customer.update",
    entityType: "customer",
    entityId: customer.id,
    metadata: { field: "home_garage", preferred_location_id: locationId, via: "portal" },
  });

  return { success: true };
}
