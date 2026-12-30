"use client";

import { useState, useTransition } from "react";
import { PhoneLink } from "@/components/phone-link";
import type { AskResult } from "@/lib/quote-question";
import { trySave } from "@/lib/try-save";

/** Call the garage or send it a question about a quote. Takes the page's own text colour. */
export function QuoteQuestion({
  garageName,
  phone,
  send,
}: {
  garageName: string;
  phone: string | null;
  send: (question: string) => Promise<AskResult>;
}) {
  const [stage, setStage] = useState<"closed" | "open" | "sent">("closed");
  const [question, setQuestion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const button = "rounded-md border border-current/25 px-4 py-2.5 text-sm font-medium disabled:opacity-50";

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await trySave(() => send(question));
      if ("error" in res) setError(res.error);
      else setStage("sent");
    });
  }

  if (stage === "sent") {
    return (
      <p role="status" className="rounded-lg border border-current/15 p-4 text-sm">
        Your question has been sent. {garageName} will get back to you by phone or email. You can still approve or decline the quote.
      </p>
    );
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-current/15 p-4">
      <h2 className="text-sm font-semibold">Not sure about something?</h2>
      {stage === "closed" ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setStage("open")} className={button}>
            Ask a question
          </button>
          {phone && (
            <PhoneLink phone={phone} className={button}>
              Call {phone}
            </PhoneLink>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-2">
          <label htmlFor="quote-question" className="text-sm">
            Your question for {garageName}
          </label>
          <textarea
            id="quote-question"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={3}
            maxLength={1000}
            required
            autoFocus
            className="w-full rounded-md border border-current/25 bg-transparent px-3 py-2 text-base sm:text-sm"
          />
          {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={pending} className={button}>
              {pending ? "Sending…" : "Send question"}
            </button>
            <button type="button" onClick={() => setStage("closed")} disabled={pending} className="px-2 text-sm underline">
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
