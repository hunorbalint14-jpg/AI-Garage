"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const MAX_AGE_MS = 5 * 60_000;
// Someone is typing, or answering "Move this booking?".
const BUSY = "input:focus, textarea:focus, select:focus, [role=alertdialog]";

// When this browser first got the page it's showing. Kept outside the component
// because the Back button can bring back an old copy.
let current = { loadedAt: "", at: 0 };

/** Reloads the page's data every few minutes while it's on screen, and on returning to it. */
export function KeepFresh({ loadedAt }: { loadedAt: string }) {
  const router = useRouter();

  useEffect(() => {
    if (current.loadedAt !== loadedAt) current = { loadedAt, at: Date.now() };
    let stopped = false;

    async function check() {
      if (document.hidden || Date.now() - current.at < MAX_AGE_MS || document.querySelector(BUSY)) return;
      // When a refresh can't reach the server, Next.js opens the address again,
      // which swaps the dashboard for the browser's "no internet" page.
      const up = await fetch("/api/health", { cache: "no-store" }).then((r) => r.ok, () => false);
      if (up && !stopped) router.refresh();
    }

    const timer = setInterval(check, 30_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [loadedAt, router]);

  return null;
}
