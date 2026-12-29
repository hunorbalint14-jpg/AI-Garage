import { expect, it } from "vitest";
import { runResult } from "./run-result";

it.each([
  ["mot_reminders", { sent: 3, failed: 1 }, "3 messages sent. 1 message couldn't be sent."],
  ["booking_confirmations", { messages_sent: 1 }, "1 message sent."],
  ["mot_reminders", { sent: 0, held: 2 }, "Nothing was sent. 2 messages waiting until this branch goes live."],
  ["mot_reminders", { sent: 0 }, "Nothing was sent. No one was due a message."],
  ["weekly_digest", { digests: 1 }, "The digest has been emailed."],
])("%s %o", (task, body, text) => {
  expect(runResult(task, body)).toBe(text);
});
