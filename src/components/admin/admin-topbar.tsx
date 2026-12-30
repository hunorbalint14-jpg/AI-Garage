"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { MenuIcon, XIcon } from "lucide-react";
import { AutoRefresh } from "@/components/admin/auto-refresh";
import { adminPageTitle } from "@/components/admin/admin-nav";

// Topbar title + refresh. Like the nav, the title is derived client-side from
// usePathname() so it updates on client-side navigation (the server layout
// doesn't re-render between admin pages). The sign-out form (server action) is
// passed in as children from the server layout. Below lg, where the side menu is
// hidden, `menu` opens under the bar.
export function AdminTopbar({
  statusUrl,
  statusDot,
  menu,
  children,
}: {
  statusUrl: string;
  statusDot: string;
  menu: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const [menuOpen, setMenuOpen] = useState(false);
  // Live data pages get the auto-refresh indicator; form pages do not
  // (support has a reply box — a refresh would wipe an in-progress draft).
  const liveRefresh =
    !pathname.startsWith("/admin/admins") &&
    !pathname.startsWith("/admin/doc-shares") &&
    !pathname.startsWith("/admin/support");

  return (
    <header
      className="relative z-40 flex items-center justify-between gap-3 border-b border-[#23272f] bg-[#15181d] px-[18px] py-3"
      onKeyDown={(e) => e.key === "Escape" && setMenuOpen(false)}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          aria-expanded={menuOpen}
          aria-controls="admin-menu"
          onClick={() => setMenuOpen((o) => !o)}
          className="-ml-1.5 inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-[#c7ccd4] hover:bg-white/[0.04] hover:text-white lg:hidden"
        >
          {menuOpen ? <XIcon aria-hidden className="size-5" /> : <MenuIcon aria-hidden className="size-5" />}
          <span className="sr-only">{menuOpen ? "Close menu" : "Open menu"}</span>
        </button>
        <h1 className="truncate text-[18px] font-semibold tracking-tight">{adminPageTitle(pathname)}</h1>
      </div>
      {menuOpen && (
        // Any tap closes it: on a link, or on the dimmed page behind.
        <div
          id="admin-menu"
          className="absolute inset-x-0 top-full h-[100dvh] bg-black/60 lg:hidden"
          onClick={() => setMenuOpen(false)}
        >
          <div className="max-h-[calc(100dvh-4rem)] overflow-y-auto border-b border-[#23272f] bg-[#15181d] px-3 pb-3">{menu}</div>
        </div>
      )}
      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        {liveRefresh && <AutoRefresh />}
        <a
          href={statusUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="hidden items-center gap-2 rounded-lg border border-[#2a2f37] bg-[#171b21] px-2.5 py-1.5 text-[12px] font-semibold text-[#c7ccd4] transition-colors hover:border-[#343b45] hover:text-white pointer-coarse:py-2.5 sm:flex"
        >
          <span aria-hidden className={`h-2 w-2 rounded-full ${statusDot}`} />
          Status page<span aria-hidden className="text-[11px] text-[#8b93a1]">↗</span>
        </a>
        {children}
      </div>
    </header>
  );
}
