"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { setActiveLocation } from "@/app/staff/active-location-actions";
import { isPrelive, PRELIVE_BADGE_LABEL } from "@/lib/prelive";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { trySave } from "@/lib/try-save";

// Marks a branch that isn't live yet, so an owner running several sites can see
// at a glance which ones are still silenced (#585).
function PreliveDot() {
  return (
    <span className="ml-1.5 rounded-[2px] border border-ws-blue-border bg-ws-blue-bg px-1 py-px text-xs font-semibold uppercase tracking-[0.04em] text-ws-blue">
      {PRELIVE_BADGE_LABEL}
    </span>
  );
}

type Location = { id: string; slug: string; name: string; live_at: string | null };

// The subdomain is the ORGANISATION; the active branch is a cookie. Switching
// posts the chosen location id to setActiveLocation (which re-checks membership)
// then refreshes so server components re-read the new operational scope.
export function LocationSwitcher({
  locations,
  currentId,
}: {
  locations: Location[];
  currentId: string;
}) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const current = locations.find((l) => l.id === currentId);
  const others = locations.filter((l) => l.id !== currentId);

  if (locations.length <= 1) {
    return <p className="px-1 text-sm text-gray-400">{current?.name ?? "—"}</p>;
  }

  function switchTo(id: string) {
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => setActiveLocation(id));
      if (result.error) setError(result.error);
      else router.refresh();
    });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={pending}
          className="flex w-full items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 pointer-coarse:min-h-11 text-sm text-gray-300 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-50"
        >
          {/* Chip sits OUTSIDE the truncating span — a long branch name must not
              clip the one badge that says nothing is being sent. */}
          <span className="flex min-w-0 items-center">
            <span className="sr-only">Branch: </span>
            <span className="truncate">{current?.name ?? "Select branch"}</span>
            {current && isPrelive(current) && <PreliveDot />}
          </span>
          <ChevronDown className="ml-1 h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-(--anchor-width)">
          {others.map((l) => (
            <DropdownMenuItem key={l.id} onClick={() => switchTo(l.id)} className="whitespace-normal">
              {l.name}
              {isPrelive(l) && <PreliveDot />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {error && <p role="alert" className="mt-1.5 text-xs text-ws-red">{error}</p>}
    </>
  );
}
