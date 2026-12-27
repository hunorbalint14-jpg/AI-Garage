"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { SESSION_EXPIRES_COOKIE } from "@/lib/session-limit";

function readExpiry(): number {
  const match = document.cookie.match(new RegExp(`(?:^|; )${SESSION_EXPIRES_COOKIE}=(\\d+)`));
  return match ? Number(match[1]) : 0;
}

// Reloads an open page when the 12-hour limit is reached, so the proxy sends it
// to sign-in instead of leaving customer details on screen.
export function SessionTimeout({ reload = () => window.location.reload() }: { reload?: () => void }) {
  const pathname = usePathname(); // re-read after a sign-in that didn't reload the page

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const expiresAt = readExpiry();
    // Already past on arrival means this device's clock is ahead of the
    // server's: reloading would loop, so leave it to the next click.
    if (expiresAt <= Date.now()) return;

    function check() {
      clearTimeout(timer);
      // Another tab may have signed in again since. A missing cookie means it
      // expired or was cleared, so the time this page started with applies.
      const end = readExpiry() || expiresAt;
      if (Date.now() >= end) reload();
      else timer = setTimeout(check, end - Date.now());
    }
    check();
    // Timers stop while a laptop sleeps, so check again when the page is back.
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  return null;
}
