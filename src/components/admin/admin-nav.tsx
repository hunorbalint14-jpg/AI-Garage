"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Active state is computed client-side from usePathname() — the /admin layout is
// a server component that does NOT re-render on client-side navigation between
// admin pages, so a server-derived active state (from the x-pathname header)
// would freeze on the first-loaded route. The top bar shows the same label.
const NAV: { href: string; label: string }[] = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/ai", label: "AI usage" },
  { href: "/admin/traffic", label: "Traffic" },
  { href: "/admin/health", label: "Health" },
  { href: "/admin/incidents", label: "Incidents" },
  { href: "/admin/admins", label: "Admins" },
  { href: "/admin/feature-flags", label: "Feature flags" },
  { href: "/admin/beta", label: "Beta features" },
  { href: "/admin/doc-shares", label: "Document links" },
  { href: "/admin/support", label: "Support" },
];

export function adminPageTitle(pathname: string): string {
  if (pathname.startsWith("/admin/orgs")) return "Garage";
  return NAV.find((n) => n.href !== "/admin" && pathname.startsWith(n.href))?.label ?? "Overview";
}

export function AdminNav({
  activeIncidents,
  openTickets = 0,
}: {
  activeIncidents: number;
  openTickets?: number;
}) {
  const pathname = usePathname() ?? "";
  const title = adminPageTitle(pathname);
  return (
    <nav aria-label="Admin" className="mt-1 flex flex-col gap-0.5">
      {NAV.map((item) => {
        const active = item.label === title || (item.href === "/admin" && title === "Garage");
        const badge =
          item.href === "/admin/incidents" && activeIncidents > 0
            ? { n: activeIncidents, label: "active" }
            : item.href === "/admin/support" && openTickets > 0
              ? { n: openTickets, label: "open" }
              : null;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`relative flex items-center justify-between gap-2 rounded-[7px] px-2.5 py-2 text-[13px] font-medium transition-colors pointer-coarse:py-3 max-lg:text-sm ${
              active
                ? "bg-white/[0.05] text-white shadow-[inset_2px_0_0_#22c55e]"
                : "text-[#9aa1ad] hover:bg-white/[0.03] hover:text-white"
            }`}
          >
            {item.label}
            {badge && (
              <span className="rounded-[10px] border border-[#5a2424] bg-[#3a1a1a] px-1.5 text-[11px] font-semibold text-[#ff7b7b]">
                {badge.n}
                <span className="sr-only"> {badge.label}</span>
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
