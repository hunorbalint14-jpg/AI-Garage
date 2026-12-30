"use client";

import { useState, useTransition } from "react";
import { Star } from "lucide-react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { submitReview } from "./actions";
import { onBrandColor } from "@/lib/brand-color";
import { trySave } from "@/lib/try-save";

const RATINGS = ["Poor", "Not great", "OK", "Good", "Excellent"];

export function ReviewForm({ token, accent }: { token: string; accent: string }) {
  const [score, setScore] = useState(0);
  const [hover, setHover] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<null | "low" | "high">(null);
  const [pending, startTransition] = useTransition();

  function handleSubmit() {
    if (score < 1) {
      setError("Please choose a rating first.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await trySave(() => submitReview(token, score, feedback));
      if ("error" in res) {
        setError(res.error);
        return;
      }
      // Belt and braces: the server only returns http(s) links, but never hand
      // anything else to location.assign.
      if (res.redirectTo && /^https?:\/\//i.test(res.redirectTo)) {
        window.location.assign(res.redirectTo);
        return;
      }
      setDone(res.lowScore ? "low" : "high");
    });
  }

  if (done) {
    return (
      <div role="status" className="text-center">
        <h2 className="text-lg font-semibold text-white">Thank you for your feedback</h2>
        <p className="mt-2 text-sm text-gray-300">
          {done === "low"
            ? "We're sorry it wasn't perfect. The garage has your comments and will look into it."
            : "We really appreciate you taking the time."}
        </p>
      </div>
    );
  }

  const active = hover || score;

  return (
    <div className="flex flex-col gap-5">
      <fieldset>
        <legend className="sr-only">Your rating</legend>
        <div className="flex justify-center gap-1.5">
          {RATINGS.map((word, i) => (
            <label key={word} onMouseEnter={() => setHover(i + 1)} onMouseLeave={() => setHover(0)} className="cursor-pointer">
              <input
                type="radio"
                name="rating"
                checked={score === i + 1}
                onChange={() => {
                  setScore(i + 1);
                  setError(null);
                }}
                aria-label={`${i + 1} out of 5, ${word}`}
                className="peer sr-only"
              />
              <Star
                aria-hidden
                className={`h-11 w-11 rounded-md p-1 peer-focus-visible:ring-2 peer-focus-visible:ring-white ${i < active ? "fill-amber-400 text-amber-400" : "text-gray-400"}`}
              />
            </label>
          ))}
        </div>
        <p className="mt-2 min-h-5 text-center text-sm text-gray-300">
          {active > 0 ? `${active} out of 5, ${RATINGS[active - 1].toLowerCase()}` : "Choose from 1 to 5 stars"}
        </p>
      </fieldset>

      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Anything you&apos;d like to add? (optional)
      <textarea
        value={feedback}
        onChange={(e) => setFeedback(e.target.value)}
        rows={3}
        maxLength={2000}
        className="w-full rounded-lg border border-white/15 p-3 text-base font-normal text-white sm:text-sm focus:outline-none focus:ring-2"
        style={{ ["--tw-ring-color" as string]: accent }}
      />
      </label>

      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}

      <button
        type="button"
        onClick={handleSubmit}
        disabled={pending}
        className="inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-opacity disabled:opacity-60"
        style={{ backgroundColor: accent, color: onBrandColor(accent) }}
      >
        {pending && <AigSpinner />}
        Submit feedback
      </button>
    </div>
  );
}
