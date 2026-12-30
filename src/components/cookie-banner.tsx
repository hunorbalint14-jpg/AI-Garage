"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

const STORAGE_KEY = "ai-garage-cookies-acknowledged";

export function CookieBanner() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time client-only mount check (localStorage); SSR-safe by design
    if (!localStorage.getItem(STORAGE_KEY)) setShow(true);
  }, []);

  function acknowledge() {
    localStorage.setItem(STORAGE_KEY, new Date().toISOString());
    setShow(false);
  }

  if (!show) return null;

  // Sticky, not fixed: at the end of the page it sits below the content, so it never hides a button for good.
  return (
    <section
      aria-label="Cookie notice"
      className="sticky bottom-0 z-50 flex shrink-0 items-center justify-center gap-3 border-t border-white/15 bg-[#15181d] px-4 py-1 text-sm text-gray-300 print:hidden"
    >
      <p>
        We only use essential cookies.{" "}
        <Link href="/privacy" className="underline" target="_blank" rel="noopener noreferrer">
          Privacy policy
        </Link>
      </p>
      <button
        type="button"
        onClick={acknowledge}
        className="min-h-11 shrink-0 px-3 font-medium text-white underline-offset-4 hover:underline"
      >
        Got it
      </button>
    </section>
  );
}
