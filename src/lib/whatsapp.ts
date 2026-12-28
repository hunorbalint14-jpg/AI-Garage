import twilio from "twilio";
import { e164 } from "@/lib/phone";

export type SendWhatsAppResult =
  | { success: true; messageSid: string }
  | { success: false; error: string };

export async function sendWhatsApp({
  to,
  body,
  from: fromOverride,
}: {
  to: string;
  body: string;
  /** Override, "whatsapp:+44..." — e.g. a location's receptionist number. */
  from?: string;
}): Promise<SendWhatsAppResult> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = fromOverride ?? process.env.TWILIO_WHATSAPP_FROM; // e.g. "whatsapp:+14155238886"

  if (!accountSid || !authToken || !from) {
    return { success: false, error: "WhatsApp not configured." };
  }

  try {
    const client = twilio(accountSid, authToken);
    const message = await client.messages.create({
      body,
      from,
      to: `whatsapp:${e164(to) ?? to}`,
    });
    return { success: true, messageSid: message.sid };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Unknown WhatsApp error",
    };
  }
}
