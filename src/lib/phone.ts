/**
 * A UK phone number, however it was typed, as +447700900123: the form Twilio
 * sends and needs. Numbers from elsewhere must include their country code.
 * Keep in step with customers.phone_e164 (migration 20261228160000).
 */
export function e164(phone: string | null | undefined): string | null {
  const digits = (phone ?? "")
    .replace(/\D/g, "")
    .replace(/^00/, "")
    // The last case is a mobile whose leading 0 a spreadsheet dropped.
    .replace(/^(440|0|(?=7\d{9}$))/, "44");
  return digits ? `+${digits}` : null;
}
