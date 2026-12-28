export const CHANNELS = ["email", "whatsapp", "sms"] as const;
export type Channel = (typeof CHANNELS)[number];

export const CHANNEL_LABEL: Record<Channel, string> = { email: "Email", whatsapp: "WhatsApp", sms: "Text message" };

export function parseChannel(value: unknown): Channel | null {
  return CHANNELS.find((c) => c === value) ?? null;
}

/**
 * The channels to send a reminder on, in the order to try them. With a
 * preferred channel the customer gets one message (`onlyOne`): the others stay
 * in the list as a fallback for when the preferred one can't be used or fails.
 */
export function reminderChannels(
  customer: { email: string | null; phone: string | null; preferred_channel?: string | null },
  allowed: string[],
): { channels: Channel[]; onlyOne: boolean } {
  const usable = CHANNELS.filter((c) => allowed.includes(c) && (c === "email" ? customer.email : customer.phone));
  const preferred = parseChannel(customer.preferred_channel);
  if (!preferred) return { channels: usable, onlyOne: false };
  return { channels: [...usable].sort((a, b) => Number(b === preferred) - Number(a === preferred)), onlyOne: true };
}
