"use client";

import Link, { useLinkStatus } from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { Spinner } from "@/components/ui/spinner";

// In-app navigation progress, shared by both portals. Unlike a route
// `loading.tsx` (which unmounts the current page and shows a fallback), this
// keeps the current page mounted and lays a translucent dim + a loading sign
// *over* it while the next route loads — so the app stays
// visible behind the overlay.
//
// Each TrackedLink reports its own `useLinkStatus().pending` into a shared
// counter; the overlay shows while the counter is > 0. Requires that the
// destination has NO `loading.tsx` (a route fallback would make the transition
// "instant" and skip the pending phase).

const NavProgressContext = createContext<{ bump: (n: number) => void; active: boolean }>({
  bump: () => {},
  active: false,
});

export function NavProgressProvider({ children }: { children: React.ReactNode }) {
  const [count, setCount] = useState(0);
  const bump = useCallback((n: number) => setCount((c) => Math.max(0, c + n)), []);
  return (
    <NavProgressContext.Provider value={{ bump, active: count > 0 }}>
      {children}
    </NavProgressContext.Provider>
  );
}

// Descendant of a <Link>: flips the shared counter while that link is pending.
function NavSignal() {
  const { pending } = useLinkStatus();
  const { bump } = useContext(NavProgressContext);
  useEffect(() => {
    if (!pending) return;
    bump(1);
    return () => bump(-1);
  }, [pending, bump]);
  return null;
}

// Drop-in replacement for next/link that participates in the nav overlay.
export function TrackedLink({ children, ...props }: React.ComponentProps<typeof Link>) {
  return (
    <Link {...props}>
      {children}
      <NavSignal />
    </Link>
  );
}

// Translucent dim + the centred loading sign: plain, unless the staff portal passes our
// mark. Rendered once, near the shell root, under a NavProgressProvider.
export function NavProgressOverlay({ children }: { children?: React.ReactNode }) {
  const { active } = useContext(NavProgressContext);
  if (!active) return null;
  // The delay keeps a page that opens at once from flashing.
  return (
    <div
      role="status"
      aria-label="Loading"
      className="fixed inset-0 z-[9999] flex animate-in fade-in delay-200 fill-mode-backwards items-center justify-center bg-[#070b12]/55 backdrop-blur-[3px]"
    >
      {children ?? <Spinner className="size-12 text-white/70" />}
    </div>
  );
}
