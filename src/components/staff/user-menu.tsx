"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { User, ShieldCheck, Bell } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { SignOutButton } from "@/app/staff/sign-out-button";

const MENU_ITEMS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/staff/account?tab=profile", label: "Profile", icon: User },
  { href: "/staff/account?tab=security", label: "Security", icon: ShieldCheck },
  { href: "/staff/account?tab=notifications", label: "Notifications", icon: Bell },
];

// The circular user avatar in the bottom-left rail. Clicking it opens a popover
// with a link to the account page + sign out.
export function UserMenu({
  initials,
  name,
  email,
  brandColor,
}: {
  initials: string;
  name: string;
  email: string | null;
  brandColor: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onEsc(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onEsc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Account"
        aria-label="Account menu"
        aria-expanded={open}
        style={{ background: `${brandColor}22`, color: "var(--color-ws-text)" }}
        className="mb-1 grid h-7 w-7 pointer-coarse:h-11 pointer-coarse:w-11 shrink-0 place-items-center rounded-full text-xs font-bold transition-shadow hover:ring-2 hover:ring-white/10"
      >
        {initials}
      </button>

      {open && (
        <div className="absolute bottom-0 left-full z-50 ml-2 w-56 rounded-lg border border-ws-border bg-ws-card p-1 shadow-xl">
          <div className="px-3 py-2">
            <p className="truncate text-sm font-semibold text-ws-text" title={name}>
              {name}
            </p>
            {email && (
              <p className="truncate text-xs text-ws-text-3" title={email}>
                {email}
              </p>
            )}
          </div>
          <div className="my-1 h-px bg-ws-border" />
          {MENU_ITEMS.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded px-3 py-2 pointer-coarse:py-3 text-sm text-ws-text-2 transition-colors hover:bg-white/[0.04] hover:text-ws-text"
            >
              <Icon className="h-4 w-4" /> {label}
            </Link>
          ))}
          <div className="my-1 h-px bg-ws-border" />
          <div className="px-1 pb-1 pt-0.5">
            <SignOutButton dark />
          </div>
        </div>
      )}
    </div>
  );
}
