"use client";

import { usePathname } from "next/navigation";
import { TrackedLink as Link } from "@/components/nav-progress";

const TABS: { href: string; label: string; exact?: boolean }[] = [
  { href: "/dashboard", label: "Overview", exact: true },
  { href: "/dashboard/quotes", label: "Quotes" },
  { href: "/dashboard/history", label: "History" },
  { href: "/dashboard/documents", label: "Documents" },
  { href: "/dashboard/plans", label: "Plans" },
  { href: "/dashboard/settings", label: "Settings" },
];

/** Tab bar for the logged-in customer portal: two rows of three on a phone, so no tab is off the edge. */
export function PortalNav({ orgColor }: { orgColor: string }) {
  const pathname = usePathname();
  return (
    <nav className="grid grid-cols-3 gap-1 border-b border-white/5 sm:flex">
      {TABS.map((t) => {
        const active = t.exact ? pathname === t.href : pathname.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-center text-sm font-medium transition-colors sm:px-4 ${
              active ? "text-white" : "border-transparent text-gray-400 hover:text-white"
            }`}
            style={active ? { borderColor: orgColor } : undefined}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
