import twilio from "twilio";
import { e164 } from "@/lib/phone";

export type SendSmsResult =
  | { success: true; messageSid: string }
  | { success: false; error: string };

export async function sendSms({
  to,
  body,
  from: fromOverride,
}: {
  to: string;
  body: string;
  /** Override the platform number — e.g. a location's receptionist number. */
  from?: string;
}): Promise<SendSmsResult> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = fromOverride ?? process.env.TWILIO_FROM_NUMBER;

  if (!accountSid || !authToken || !from) {
    return { success: false, error: "Twilio not configured." };
  }

  try {
    const client = twilio(accountSid, authToken);
    const message = await client.messages.create({
      body,
      from,
      to: e164(to) ?? to,
    });
    return { success: true, messageSid: message.sid };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Unknown SMS error",
    };
  }
}
