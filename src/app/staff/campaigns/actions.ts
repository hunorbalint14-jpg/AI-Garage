"use server";

import { AiLimitError } from "@/lib/ai-allowance";
import { revalidatePath } from "next/cache";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmailBatch, tenantBookingUrl, type BatchEmailItemResult } from "@/lib/email";
import { logAudit } from "@/lib/audit";
import { sendSms, type SendSmsResult } from "@/lib/sms";
import { textParts, textsThisMonth } from "@/lib/text-allowance";
import { sendWhatsApp, type SendWhatsAppResult } from "@/lib/whatsapp";
import { mintUnsubscribeLinks } from "@/lib/unsubscribe";
import { allRows } from "@/lib/all-rows";
import { garageLabel, addressOneLine } from "@/lib/garage-identity";
import { mapWithConcurrency, chunk } from "@/lib/concurrency";
import { draftBroadcastMessage } from "@/lib/ai-messages";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { entitledTo, UPGRADE_MESSAGE } from "@/lib/tenant-plans";

type Customer = {
  id: string;
  email: string | null;
  phone: string | null;
  marketing_email_consent: boolean;
  marketing_sms_consent: boolean;
};

const canEmail = (c: Customer) => !!c.email && c.marketing_email_consent;
const canText = (c: Customer) => !!c.phone && c.marketing_sms_consent;

// Only customers whose HOME branch is the one sending, so each is reached
// once, by their home branch, never twice across branches.
function loadCustomers(admin: ReturnType<typeof createAdminClient>, organizationId: string, locationId: string) {
  return allRows<Customer>((from, to) =>
    admin
      .from("customers")
      .select("id, email, phone, marketing_email_consent, marketing_sms_consent")
      .eq("organization_id", organizationId)
      .eq("preferred_location_id", locationId)
      .is("anonymized_at", null)
      .order("id")
      .range(from, to),
  );
}

export type DraftBroadcastPreviewResult =
  | { error: string }
  | { subject: string; email: string; sms: string; emailCount: number; smsCount: number; whatsappCount: number };

export async function draftBroadcastPreview(
  topic: string,
  channels: ("email" | "sms" | "whatsapp")[],
): Promise<DraftBroadcastPreviewResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "campaigns")) return { error: "Permission denied." };
  if (!entitledTo(ctx.tenantBilling, "campaigns")) return { error: UPGRADE_MESSAGE.campaigns };

  const limited = await enforceRateLimit("ai", ctx.user.id);
  if (!limited.ok) return tooManyAttemptsError(limited.retryAfter);

  const admin = createAdminClient();

  const [customers, orgRes] = await Promise.all([
    loadCustomers(admin, ctx.organization.id, ctx.location.id),
    admin.from("organizations").select("name, phone, ai_brief").eq("id", ctx.organization.id).maybeSingle(),
  ]);

  const emailCount = channels.includes("email") ? customers.filter(canEmail).length : 0;
  const smsCount = channels.includes("sms") ? customers.filter(canText).length : 0;
  const whatsappCount = channels.includes("whatsapp") ? customers.filter(canText).length : 0;

  if (emailCount + smsCount + whatsappCount === 0) {
    return { error: "No customers at this branch have agreed to marketing by these channels." };
  }

  const garageName = orgRes.data?.name ?? ctx.organization.name;
  const garagePhone = orgRes.data?.phone ?? null;
  const aiBrief = (orgRes.data as { ai_brief?: string | null } | null)?.ai_brief ?? null;

  try {
    const drafted = await draftBroadcastMessage(
      {
        garageName,
        garagePhone,
        topic,
        needEmail: channels.includes("email"),
        needSms: channels.includes("sms"),
        aiBrief,
      },
      {
        locationId: ctx.location.id,
        organizationId: ctx.organization.id,
        userId: ctx.user.id,
        feature: "campaign_draft",
      },
    );
    return { ...drafted, emailCount, smsCount, whatsappCount };
  } catch (err) {
    if (err instanceof AiLimitError) return { error: err.message };
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `AI draft failed: ${msg}` };
  }
}

export type SendBroadcastResult =
  | { error: string }
  | {
      success: true;
      emailSent: number;
      smsSent: number;
      whatsappSent: number;
      emailFailed: number;
      smsFailed: number;
      whatsappFailed: number;
      skippedNoEmail: number;
      skippedNoPhone: number;
      skippedNoEmailConsent: number;
      skippedNoSmsConsent: number;
      failureSamples: { recipient: string; channel: string; reason: string }[];
    };

// Sent and logged this many customers at a time, so a run that is cut short
// still has a record of who got the message.
// shortcut: one request sends everyone, and the page allows 300 seconds: about
// 8,000 texts. Past that, move the sending to a background queue.
const CUSTOMERS_PER_ROUND = 500;

export async function sendBroadcast(
  subjectInput: string,
  emailText: string | null,
  smsText: string | null,
  whatsappText: string | null,
): Promise<SendBroadcastResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "campaigns")) return { error: "Permission denied." };
  if (!entitledTo(ctx.tenantBilling, "campaigns")) return { error: UPGRADE_MESSAGE.campaigns };

  const admin = createAdminClient();

  const [customers, { data: orgRow }, { data: locRow }] = await Promise.all([
    loadCustomers(admin, ctx.organization.id, ctx.location.id),
    admin.from("organizations").select("name").eq("id", ctx.organization.id).maybeSingle(),
    admin.from("locations").select("address").eq("id", ctx.location.id).maybeSingle(),
  ]);

  if (!customers.length) return { error: "No customers found." };

  const cleanSubject = subjectInput.trim().slice(0, 120);
  if (!cleanSubject) return { error: "Subject is required." };
  const subject = cleanSubject;

  // Sign every message with the sending branch (+ address) so a recipient knows
  // exactly who/where it's from — the booking link already points at this branch.
  const orgName = (orgRow as { name: string } | null)?.name ?? ctx.organization.name;
  const where = garageLabel({ orgName, locationName: ctx.location.name });
  const addrLine = addressOneLine((locRow as { address: string | null } | null)?.address ?? null);
  const signature = `${where}${addrLine ? `\n📍 ${addrLine}` : ""}`;

  const bookingUrl = tenantBookingUrl(ctx.organization.slug);
  const bookingCta = { url: bookingUrl, label: "Visit our garage" };

  let unsubscribeLinks: Awaited<ReturnType<typeof mintUnsubscribeLinks>>;
  try {
    unsubscribeLinks = await mintUnsubscribeLinks(admin, {
      customerIds: customers
        .filter((c) => (emailText && canEmail(c)) || ((smsText || whatsappText) && canText(c)))
        .map((c) => c.id),
      organization: ctx.organization,
      source: "campaign",
    });
  } catch (err) {
    console.error("[campaigns]", err);
    return { error: "Couldn't create the unsubscribe links, so nothing was sent. Please try again." };
  }
  const smsWithLink = (body: string, customerId: string) =>
    `${body}\n${signature}\n${bookingUrl}\nOpt out: ${unsubscribeLinks.get(customerId)!.pageUrl}`;

  // Say so before anything goes out, rather than stop part-way down the list.
  const texting = smsText || whatsappText ? customers.filter(canText) : [];
  if (texting.length > 0) {
    const each = (smsText ? textParts(smsWithLink(smsText, texting[0].id)) : 0) + (whatsappText ? 1 : 0);
    const needed = each * texting.length;
    const usage = await textsThisMonth(ctx.organization.id).catch(() => null);
    if (!usage) return { error: "Couldn't check how many texts you have left, so nothing was sent. Please try again." };
    const left = Math.max(0, usage.limit - usage.used);
    if (needed > left) {
      const parts = each > 1 ? ` (${texting.length} customers, ${each} texts each because of its length)` : "";
      return { error: `This campaign needs ${needed} texts${parts}, and your garage has ${left} left this month. Nothing was sent. Send it by email instead, or shorten the text.` };
    }
  }
  const emailWithSignature = (body: string) => `${body}\n\n${signature}`;

  let emailSent = 0, emailFailed = 0, smsSent = 0, smsFailed = 0, whatsappSent = 0, whatsappFailed = 0;
  let skippedNoEmail = 0, skippedNoPhone = 0, skippedNoEmailConsent = 0, skippedNoSmsConsent = 0;
  const failureSamples: { recipient: string; channel: string; reason: string }[] = [];
  const pushFailure = (recipient: string, channel: string, reason: string) => {
    if (failureSamples.length < 10) failureSamples.push({ recipient, channel, reason });
  };

  // Partition recipients per channel up front (counting skips), then send each
  // channel in bulk: Resend's batch endpoint for email, a bounded concurrency
  // pool for Twilio.
  for (const round of chunk(customers, CUSTOMERS_PER_ROUND)) {
    const emailRecipients: Customer[] = [];
    const smsRecipients: Customer[] = [];
    const whatsappRecipients: Customer[] = [];

    for (const customer of round) {
      if (emailText) {
        if (!customer.email) skippedNoEmail++;
        else if (!customer.marketing_email_consent) skippedNoEmailConsent++;
        else emailRecipients.push(customer);
      }
      if (smsText) {
        if (!customer.phone) skippedNoPhone++;
        else if (!customer.marketing_sms_consent) skippedNoSmsConsent++;
        else smsRecipients.push(customer);
      }
      if (whatsappText) {
        if (!customer.phone) {
          // already counted under skippedNoPhone if smsText also empty; only add when not double-counted
          if (!smsText) skippedNoPhone++;
        } else if (!customer.marketing_sms_consent) {
          if (!smsText) skippedNoSmsConsent++;
        } else {
          whatsappRecipients.push(customer);
        }
      }
  }

  const TWILIO_CONCURRENCY = 8;
  const [emailResults, smsResults, whatsappResults] = await Promise.all([
    emailText
      ? sendEmailBatch(
          emailRecipients.map((c) => ({
            to: c.email!,
            organizationId: ctx.organization.id,
            locationId: ctx.location.id,
            subject,
            text: emailWithSignature(emailText),
            cta: bookingCta,
            unsubscribe: unsubscribeLinks.get(c.id),
          })),
        )
      : Promise.resolve([] as BatchEmailItemResult[]),
    mapWithConcurrency(smsRecipients, TWILIO_CONCURRENCY, (c) =>
      sendSms({ organizationId: ctx.organization.id, to: c.phone!, body: smsWithLink(smsText ?? "", c.id) }),
    ),
    mapWithConcurrency(whatsappRecipients, TWILIO_CONCURRENCY, (c) =>
      sendWhatsApp({ organizationId: ctx.organization.id, to: c.phone!, body: smsWithLink(whatsappText ?? "", c.id) }),
    ),
  ]);

  const settledToResult = (r: PromiseSettledResult<SendSmsResult | SendWhatsAppResult>) =>
    r.status === "fulfilled"
      ? r.value
      : ({ success: false, error: String(r.reason) } as const);

  type ReminderRow = {
    location_id: string;
    customer_id: string;
    vehicle_id: null;
    type: "campaign";
    channel: "email" | "sms" | "whatsapp";
    recipient_email: string | null;
    recipient_phone: string | null;
    subject: string;
    message_text: string;
    status: "sent" | "failed";
    error_message: string | null;
    resend_email_id?: string | null;
  };
  const rows: ReminderRow[] = [];

  emailRecipients.forEach((customer, i) => {
    const result = emailResults[i];
    rows.push({
      location_id: ctx.location.id,
      customer_id: customer.id,
      vehicle_id: null,
      type: "campaign",
      channel: "email",
      recipient_email: customer.email,
      recipient_phone: null,
      subject,
      message_text: emailText!,
      status: result.success ? "sent" : "failed",
      error_message: result.error,
      resend_email_id: result.messageId,
    });
    if (result.success) emailSent++;
    else {
      emailFailed++;
      pushFailure(customer.email!, "email", result.error ?? "Unknown email error");
    }
  });

  smsRecipients.forEach((customer, i) => {
    const result = settledToResult(smsResults[i]);
    rows.push({
      location_id: ctx.location.id,
      customer_id: customer.id,
      vehicle_id: null,
      type: "campaign",
      channel: "sms",
      recipient_email: null,
      recipient_phone: customer.phone,
      subject,
      message_text: smsText!,
      status: result.success ? "sent" : "failed",
      error_message: result.success ? null : result.error,
    });
    if (result.success) smsSent++;
    else {
      smsFailed++;
      pushFailure(customer.phone!, "sms", result.error);
    }
  });

  whatsappRecipients.forEach((customer, i) => {
    const result = settledToResult(whatsappResults[i]);
    rows.push({
      location_id: ctx.location.id,
      customer_id: customer.id,
      vehicle_id: null,
      type: "campaign",
      channel: "whatsapp",
      recipient_email: null,
      recipient_phone: customer.phone,
      subject,
      message_text: whatsappText!,
      status: result.success ? "sent" : "failed",
      error_message: result.success ? null : result.error,
    });
    if (result.success) whatsappSent++;
    else {
      whatsappFailed++;
      pushFailure(customer.phone!, "whatsapp", result.error);
    }
  });

  // Outcome log rows in bulk (was one insert round-trip per send). Insert
  // failures are logged but don't fail the broadcast — the sends already went.
  for (const insertChunk of chunk(rows, 500)) {
    const { error: insertError } = await admin.from("reminders").insert(insertChunk);
    if (insertError) console.error("[campaigns] reminders insert failed:", insertError.message);
  }
  }

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "campaign.send",
    entityType: "location",
    entityId: ctx.location.id,
    metadata: {
      subject,
      email_sent: emailSent,
      sms_sent: smsSent,
      whatsapp_sent: whatsappSent,
      email_failed: emailFailed,
      sms_failed: smsFailed,
      whatsapp_failed: whatsappFailed,
      skipped_no_email_consent: skippedNoEmailConsent,
      skipped_no_sms_consent: skippedNoSmsConsent,
    },
  });

  revalidatePath("/staff/campaigns");
  revalidatePath("/staff/reminders");
  return {
    success: true,
    emailSent,
    smsSent,
    whatsappSent,
    emailFailed,
    smsFailed,
    whatsappFailed,
    skippedNoEmail,
    skippedNoPhone,
    skippedNoEmailConsent,
    skippedNoSmsConsent,
    failureSamples,
  };
}
