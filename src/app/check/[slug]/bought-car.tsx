"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { trySave } from "@/lib/try-save";
import { markCarBought } from "./actions";

export function BoughtCar({
  slug,
  token,
  garageName,
  hasProblems,
  bought,
}: {
  slug: string;
  token: string;
  garageName: string;
  hasProblems: boolean;
  /** Null until the buyer says they bought it. */
  bought: { isTheirs: boolean; quoteWanted: boolean } | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [quoteWanted, setQuoteWanted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleBought() {
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => markCarBought(slug, token, quoteWanted));
      if ("error" in result) setError(result.error);
      else router.refresh();
    });
  }

  if (bought) {
    return (
      <section role="status" className="rounded-lg border border-green-500/30 bg-green-500/10 p-4 text-green-400 print:hidden">
        <h2 className="text-lg font-semibold">Enjoy your new car</h2>
        <p className="mt-2 text-sm">
          {bought.isTheirs
            ? `${garageName} now has it on file as yours, and can remind you when its MOT is due.`
            : `Thanks for telling us. ${garageName} will check its records and finish putting the car in your name.`}
          {bought.quoteWanted && " They'll send you a quote for the repairs."}
        </p>
        {bought.isTheirs && (
          <a href="/dashboard" className="mt-2 inline-block text-sm font-semibold underline">
            See it in your account
          </a>
        )}
      </section>
    );
  }

  return (
    <section className="dark rounded-lg border border-white/10 bg-white/[0.03] p-4 print:hidden">
      <h2 className="text-lg font-semibold">Bought this car?</h2>
      <p className="mt-2 text-sm">Tell us and we&apos;ll put it on file as yours, so we can remind you when its MOT is due.</p>
      {hasProblems && (
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={quoteWanted}
            onChange={(e) => setQuoteWanted(e.target.checked)}
            disabled={pending}
            className="mt-0.5 h-4 w-4 accent-current"
          />
          Send me a quote for the repairs in this report
        </label>
      )}
      <Button className="mt-3 bg-primary text-primary-foreground hover:bg-primary/80" onClick={handleBought} disabled={pending}>
        {pending && <Spinner />}
        I bought this car
      </Button>
      {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
    </section>
  );
}
