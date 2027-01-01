import twilio from "twilio";
import { e164 } from "@/lib/phone";
import { returnTexts, takeTexts } from "@/lib/text-allowance";

export type SendWhatsAppResult =
  | { success: true; messageSid: string }
  | { success: false; error: string };

export async function sendWhatsApp({
  to,
  body,
  organizationId,
  from: fromOverride,
}: {
  to: string;
  body: string;
  /** The garage whose monthly texts it comes out of. */
  organizationId: string;
  /** The AI receptionist's number, "whatsapp:+44...". Its messages have their own limit, so they aren't counted. */
  from?: string;
}): Promise<SendWhatsAppResult> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = fromOverride ?? process.env.TWILIO_WHATSAPP_FROM; // e.g. "whatsapp:+14155238886"

  if (!accountSid || !authToken || !from) {
    return { success: false, error: "WhatsApp not configured." };
  }

  const refused = fromOverride ? null : await takeTexts(organizationId, 1);
  if (refused) return { success: false, error: refused };

  try {
    const client = twilio(accountSid, authToken);
    const message = await client.messages.create({
      body,
      from,
      to: `whatsapp:${e164(to) ?? to}`,
    });
    return { success: true, messageSid: message.sid };
  } catch (err) {
    if (!fromOverride) await returnTexts(organizationId, 1);
    return {
      success: false,
      error: err instanceof Error ? err.message : "Unknown WhatsApp error",
    };
  }
}
