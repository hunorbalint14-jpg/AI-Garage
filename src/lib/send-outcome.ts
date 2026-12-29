export type SendOutcome = { error: string } | { success: true; channels: string[]; failed: string[] };

/** What to tell staff after a send: an error when nothing went out, and what didn't when only part did. */
export function sendOutcome(channels: string[], failed: string[]): SendOutcome {
  if (channels.length > 0) return { success: true, channels, failed };
  return { error: failed.length > 0 ? `Nothing was sent. ${notSent(failed)}` : "Nothing was sent. Choose at least one way to send it." };
}

export const notSent = (failed: string[]) => `Didn't send: ${failed.join(", ").replaceAll(".)", ")")}.`;
