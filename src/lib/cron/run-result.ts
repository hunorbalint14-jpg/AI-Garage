/** What to tell staff after "Run now", from the counts the cron route answers with. */
export function runResult(taskType: string, body: Record<string, unknown> | null): string {
  const n = (key: string) => (typeof body?.[key] === "number" ? (body[key] as number) : 0);
  const messages = (count: number) => `${count} message${count === 1 ? "" : "s"}`;

  if (taskType === "tyre_care") return "Finished. Anything due is on the Tyre care page.";
  if (taskType === "weekly_digest") return n("digests") > 0 ? "The digest has been emailed." : "No digest was sent.";

  const sent = n("sent") + n("messages_sent");
  const parts = [sent > 0 ? `${messages(sent)} sent.` : "Nothing was sent."];
  if (n("failed") > 0) parts.push(`${messages(n("failed"))} couldn't be sent.`);
  if (n("held") > 0) parts.push(`${messages(n("held"))} waiting until this branch goes live.`);
  if (parts.length === 1 && sent === 0) parts.push("No one was due a message.");
  return parts.join(" ");
}
