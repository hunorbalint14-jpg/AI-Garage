import twilio from "twilio";
import { e164 } from "@/lib/phone";
import { plainText, returnTexts, takeTexts, textParts } from "@/lib/text-allowance";

export type SendSmsResult =
  | { success: true; messageSid: string }
  | { success: false; error: string };

export async function sendSms({
  to,
  body: written,
  organizationId,
  from: fromOverride,
}: {
  to: string;
  body: string;
  /** The garage whose monthly texts it comes out of. */
  organizationId: string;
  /** The AI receptionist's number. Its texts have their own limit, so they aren't counted. */
  from?: string;
}): Promise<SendSmsResult> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = fromOverride ?? process.env.TWILIO_FROM_NUMBER;

  if (!accountSid || !authToken || !from) {
    return { success: false, error: "Twilio not configured." };
  }

  const body = plainText(written);
  const counted = fromOverride ? 0 : textParts(body);
  const refused = counted ? await takeTexts(organizationId, counted) : null;
  if (refused) return { success: false, error: refused };

  try {
    const client = twilio(accountSid, authToken);
    const message = await client.messages.create({
      body,
      from,
      to: e164(to) ?? to,
    });
    return { success: true, messageSid: message.sid };
  } catch (err) {
    if (counted) await returnTexts(organizationId, counted);
    return {
      success: false,
      error: err instanceof Error ? err.message : "Unknown SMS error",
    };
  }
}
