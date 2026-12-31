"use client";

import { usePathname } from "next/navigation";
import {
  NavProgressProvider,
  NavProgressOverlay,
  TrackedLink as Link,
} from "@/components/nav-progress";
import { AigMark } from "@/components/ui/aig-loader";
import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Search, ChevronLeft, ChevronDown, MapPin, X } from "lucide-react";
import { LocationSwitcher } from "@/components/staff/location-switcher";
import { SignOutButton } from "@/app/staff/sign-out-button";
import { UserMenu } from "@/components/staff/user-menu";
import { CommandPalette, openCommandPalette } from "@/components/staff/command-palette";
import {
  filterModulesForRole,
  findActive,
  type NavModule,
  type NavItem,
} from "@/components/staff/staff-modules";
import { hasFreshRelease } from "@/lib/release-notes";
import { WhatsNewPopup } from "@/components/staff/whats-new-popup";
import type { Permissions } from "@/app/staff/staff-members/constants";
import { onBrandColor } from "@/lib/brand-color";

// Chips rendered after a nav label: BETA for early-access surfaces, NEW on
// "What's new" while the latest release note is under two weeks old.
function NavChips({ item }: { item: NavItem }) {
  return (
    <>
      {item.beta && (
        <span className="ml-auto rounded border border-ws-amber-border bg-ws-amber-bg px-1 py-px text-xs tracking-[0.04em] text-ws-amber">
          BETA
        </span>
      )}
      {item.key === "whats-new" && hasFreshRelease() && (
        <span className="ml-auto rounded border border-ws-green-border bg-ws-green-bg px-1 py-px text-xs tracking-[0.04em] text-ws-green">
          NEW
        </span>
      )}
    </>
  );
}

type Location = { id: string; slug: string; name: string; live_at: string | null };

// Runs when a tab becomes the selected one, so it isn't left off the screen's edge.
function scrollIntoStrip(tab: HTMLAnchorElement | null) {
  tab?.scrollIntoView({ inline: "center", block: "nearest" });
}

export function StaffShell({
  brandColor,
  orgRole,
  locationPermissions,
  orgName,
  orgInitials,
  orgLogoUrl,
  userName,
  userEmail,
  userInitials,
  locations,
  currentLocationId,
  role,
  hiddenNavKeys,
  garageSince,
  children,
}: {
  brandColor: string;
  orgRole?: "owner" | "admin" | "accountant" | null;
  locationPermissions?: Permissions | null;
  orgName: string;
  orgInitials: string;
  orgLogoUrl: string | null;
  userName: string;
  userEmail: string | null;
  userInitials: string;
  locations: Location[];
  currentLocationId: string;
  role: string;
  /** Nav items to hide — surfaces whose feature flag is off for this account. */
  hiddenNavKeys?: string[];
  /** When this garage joined. */
  garageSince?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname() || "/staff";
  const hiddenKey = (hiddenNavKeys ?? []).join(",");
  const modules = useMemo(() => {
    const hidden = new Set(hiddenKey ? hiddenKey.split(",") : []);
    return filterModulesForRole({ orgRole: orgRole ?? null, locationPermissions })
      .map((m) => ({ ...m, items: m.items.filter((i) => !hidden.has(i.key)) }))
      .filter((m) => m.items.length > 0);
  }, [orgRole, locationPermissions, hiddenKey]);
  const { module: activeModule, item: activeItem } = findActive(pathname, modules);
  // Nav-item keys this user can see — the palette gates its create-actions on
  // the same set, so Cmd+K never offers a verb the nav would hide.
  const allowedNavKeys = useMemo(
    () => modules.flatMap((m) => m.items.map((i) => i.key)),
    [modules],
  );
  const onBrand = useMemo(() => onBrandColor(brandColor), [brandColor]);
  const multiBranch = locations.length > 1;
  const currentBranchName = locations.find((l) => l.id === currentLocationId)?.name ?? null;

  // Tablet/mobile UI state. Drawer = tablet portrait pane; sheet = mobile picker.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const drawer = useRef<HTMLElement>(null);
  const drawerOpener = useRef<HTMLElement | null>(null);
  // Not a modal dialog: the icon rail beside the drawer stays usable while it's open.
  useEffect(() => {
    if (!drawerOpen) return;
    drawer.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // Here, so it also runs when a new page closes the drawer.
      drawerOpener.current?.focus();
    };
  }, [drawerOpen]);

  // Auto-close overlays on navigation so the user lands on the new page
  // without anything in the way. React docs recommend this "compare prop
  // during render" pattern over a useEffect for state-derived-from-props
  // (avoids cascading-render lint warning).
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    setDrawerOpen(false);
    setSheetOpen(false);
  }

  return (
    <NavProgressProvider>
    {/* print: only the page itself, at full length: a fixed-height shell prints one sheet and cuts off the rest. */}
    <div ref={shell} className="flex h-dvh overflow-hidden bg-ws-page text-ws-text dark print:block print:h-auto print:overflow-visible print:bg-white print:text-black">
      {/* ─────────────────────────── RAIL ─────────────────────────── */}
      <aside aria-label="Menu and account" className="hidden sm:flex print:hidden w-[64px] shrink-0 flex-col items-center border-r border-ws-border bg-ws-rail py-3 z-20">
        <OrgChip initials={orgInitials} brandColor={brandColor} onBrand={onBrand} logoUrl={orgLogoUrl} />
        <div className="my-3 h-px w-6 bg-ws-border" />

        {/* Global search (Ctrl/Cmd+K) */}
        <button
          onClick={openCommandPalette}
          className="group relative mb-1 grid h-11 w-11 place-items-center rounded-lg text-ws-text-2 transition-colors hover:bg-ws-hover hover:text-ws-text"
          aria-label="Search (Ctrl+K)"
        >
          <Search className="h-[19px] w-[19px]" />
          <span className="pointer-events-none absolute left-full ml-2 top-1/2 -translate-y-1/2 hidden group-hover:lg:block whitespace-nowrap rounded border border-ws-border bg-ws-rail px-2.5 py-1 text-xs text-ws-text shadow-lg z-50">
            Search <kbd className="ml-1 text-xs text-ws-text-3">Ctrl K</kbd>
          </span>
        </button>

        <nav aria-label="Main menu" className="flex flex-1 flex-col items-center gap-1 w-full">
          {modules.map((m) => {
            const isActive = !!activeItem && m.key === activeModule.key;
            // First item in module is the "module home" we navigate to when
            // clicked from the rail. Pane shows full sub-list.
            const moduleHome = m.items[0].href;
            return (
              <Link
                key={m.key}
                href={moduleHome}
                aria-current={isActive ? "true" : undefined}
                className="flex w-14 flex-col items-center gap-0.5 rounded-lg py-1.5 text-ws-text-2 transition-colors hover:text-ws-text"
                style={
                  isActive
                    ? { background: brandColor, color: onBrand }
                    : undefined
                }
                onClick={(e) => {
                  // On tablet, opening a module also reveals its pane
                  if (window.matchMedia("(max-width: 1023px)").matches) {
                    drawerOpener.current = e.currentTarget;
                    setDrawerOpen(true);
                  }
                }}
              >
                <m.icon className="h-[19px] w-[19px]" />
                <span className="text-xs font-medium">{m.label}</span>
              </Link>
            );
          })}
        </nav>

        <UserMenu
          initials={userInitials}
          name={userName}
          email={userEmail}
          brandColor={brandColor}
        />
      </aside>

      {/* ──────────────────────── CONTEXT PANE ─────────────────────── */}
      {/* lg+: pinned, in flow. md and below: drawer overlay (controlled by drawerOpen). */}
      <PaneWrapper drawer={drawer} drawerOpen={drawerOpen}>
        <ContextPane
          module={activeModule}
          activeItemKey={activeItem?.key}
          brandColor={brandColor}
          orgName={orgName}
          role={role}
          locations={locations}
          currentLocationId={currentLocationId}
          userName={userName}
          userEmail={userEmail}
          onCloseDrawer={() => setDrawerOpen(false)}
        />
      </PaneWrapper>

      {/* Scrim behind drawer on tablet */}
      {drawerOpen && (
        <button
          aria-label="Close menu"
          onClick={() => setDrawerOpen(false)}
          className="lg:hidden fixed inset-0 z-10 bg-black/40 cursor-default"
        />
      )}

      {/* ──────────────────────── MAIN COLUMN ──────────────────────── */}
      <div className="flex min-w-0 flex-1 flex-col print:block">
        {/* Mobile header (sm and below) */}
        {/* pr reserves space for the fixed support-launcher + bell cluster the
            layout floats over the header's right side. */}
        <header className="sm:hidden print:hidden flex items-center gap-2 border-b border-ws-border bg-ws-card py-1.5 pl-3 pr-[104px]">
          <OrgChip initials={orgInitials} brandColor={brandColor} onBrand={onBrand} logoUrl={orgLogoUrl} size={28} />
          <button
            onClick={() => setSheetOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            className="flex min-h-11 flex-1 min-w-0 items-center gap-1.5 text-left"
          >
            <span className="sr-only">Menu:</span>
            <div className="min-w-0">
              <div className="flex items-center gap-1 truncate text-xs uppercase tracking-[0.04em] text-ws-text-3">
                {multiBranch && currentBranchName ? (
                  <>
                    <MapPin className="h-2.5 w-2.5 shrink-0" style={{ color: brandColor }} />
                    <span className="truncate font-semibold text-ws-text">
                      {currentBranchName}
                    </span>
                  </>
                ) : (
                  <span className="truncate">{orgName}</span>
                )}
              </div>
              <div className="flex items-center gap-1 truncate text-[15px] font-bold leading-tight">
                {activeItem ? (
                  <>
                    <span>{activeModule.label}</span>
                    <span className="text-ws-text-3">·</span>
                    <span className="font-medium text-ws-text-2">{activeItem.label}</span>
                  </>
                ) : (
                  "All pages"
                )}
                <ChevronDown className="h-3 w-3 text-ws-text-3" />
              </div>
            </div>
          </button>
          <button
            onClick={openCommandPalette}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-ws-hover"
            aria-label="Search"
          >
            <Search className="h-4 w-4" />
          </button>
        </header>

        {/* Mobile sub-page strip */}
        <nav aria-label={`${activeModule.label} pages`} className="sm:hidden print:hidden flex gap-1.5 overflow-x-auto border-b border-ws-border px-3 bg-ws-page">
          {activeModule.items.map((s) => {
            const isActive = s.key === activeItem?.key;
            const Icon = s.icon;
            return (
              <Link
                key={s.key}
                ref={isActive ? scrollIntoStrip : undefined}
                href={s.href}
                aria-current={isActive ? "page" : undefined}
                className="flex min-h-11 shrink-0 items-center rounded-lg focus-visible:-outline-offset-2"
              >
                <span
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap"
                  style={
                    isActive
                      ? { background: brandColor, color: onBrand, fontWeight: 700 }
                      : { background: "var(--color-ws-hover)", color: "var(--color-ws-text-2)" }
                  }
                >
                  <Icon className="h-3 w-3" />
                  {s.label}
                </span>
              </Link>
            );
          })}
        </nav>

        {/* Page body */}
        {/* The top padding keeps page headers and banners clear of the fixed help + bell buttons. */}
        {/* `relative` keeps absolutely placed content (sr-only text included) inside this scroller; without it the page scrolls on into blank space. */}
        <main id="main" tabIndex={-1} className="relative flex-1 overflow-auto outline-none p-6 pb-24 sm:pt-14 sm:pb-6 lg:p-8 lg:pt-14 print:overflow-visible print:p-0">
          {children}
        </main>

        {/* Mobile bottom tab bar */}
        <nav aria-label="Main menu" className="sm:hidden print:hidden fixed inset-x-0 bottom-0 z-30 flex border-t border-ws-border bg-ws-card/95 backdrop-blur px-1 pb-3 pt-1.5">
          {modules.map((m) => {
            const isActive = !!activeItem && m.key === activeModule.key;
            const Icon = m.icon;
            return (
              <Link
                key={m.key}
                href={m.items[0].href}
                aria-current={isActive ? "true" : undefined}
                className="relative flex flex-1 flex-col items-center justify-center gap-0.5 py-1"
                style={{ color: isActive ? "#ffffff" : "var(--color-ws-text-2)" }}
              >
                <Icon className="h-5 w-5" />
                <span className="text-xs" style={{ fontWeight: isActive ? 700 : 500 }}>
                  {m.label}
                </span>
                {isActive && (
                  <span
                    className="absolute bottom-0 h-[2.5px] w-4 rounded"
                    style={{ background: brandColor }}
                  />
                )}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Mobile module sheet */}
      <Dialog.Root open={sheetOpen} onOpenChange={setSheetOpen}>
        <ModuleSheet
          container={shell}
          modules={modules}
          activeModuleKey={activeModule.key}
          activeItemKey={activeItem?.key}
          brandColor={brandColor}
          onBrand={onBrand}
          orgName={orgName}
          role={role}
          locations={locations}
          currentLocationId={currentLocationId}
          userName={userName}
          userEmail={userEmail}
          onClose={() => setSheetOpen(false)}
        />
      </Dialog.Root>
      <CommandPalette allowedNavKeys={allowedNavKeys} container={shell} />
      <WhatsNewPopup garageSince={garageSince} />
      <NavProgressOverlay>
        <AigMark />
      </NavProgressOverlay>
    </div>
    </NavProgressProvider>
  );
}

/* ─────────────────────────── sub-components ─────────────────────────── */

function PaneWrapper({
  drawer,
  drawerOpen,
  children,
}: {
  drawer: React.RefObject<HTMLElement | null>;
  drawerOpen: boolean;
  children: React.ReactNode;
}) {
  // lg and up: in-flow flex item, always visible.
  // md and below: fixed-position overlay drawer; visible only when drawerOpen.
  return (
    <>
      {/* Pinned pane (desktop only) */}
      <aside aria-label="Branch and pages" className="hidden lg:flex print:hidden w-[220px] shrink-0 flex-col border-r border-ws-border bg-ws-card">
        {children}
      </aside>
      {/* Drawer pane (sm-md only) */}
      <aside
        ref={drawer}
        tabIndex={-1}
        aria-label="Branch and pages"
        className={
          "outline-none lg:hidden print:hidden fixed top-0 bottom-0 left-[64px] z-20 w-[240px] flex-col border-r border-ws-border bg-ws-card shadow-2xl transition-transform " +
          (drawerOpen ? "translate-x-0 flex" : "-translate-x-full hidden")
        }
      >
        {children}
      </aside>
    </>
  );
}

function ContextPane({
  module,
  activeItemKey,
  brandColor,
  orgName,
  role,
  locations,
  currentLocationId,
  userName,
  userEmail,
  onCloseDrawer,
}: {
  module: NavModule;
  activeItemKey?: string;
  brandColor: string;
  orgName: string;
  role: string;
  locations: Location[];
  currentLocationId: string;
  userName: string;
  userEmail: string | null;
  onCloseDrawer: () => void;
}) {
  return (
    <>
      <div className="flex items-center justify-between border-b border-ws-border px-4 pb-3 pt-4">
        <div className="min-w-0">
          <div className="text-[15px] font-bold text-ws-text">{module.label}</div>
          <div className="text-xs uppercase tracking-[0.04em] text-ws-text-3 mt-1 truncate">
            {orgName} · {role.toUpperCase()}
          </div>
        </div>
        <button
          onClick={onCloseDrawer}
          className="lg:hidden grid h-7 w-7 pointer-coarse:h-11 pointer-coarse:w-11 place-items-center rounded text-ws-text-3 hover:bg-ws-hover"
          aria-label="Close menu"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
      </div>

      <div className="border-b border-ws-border px-3 py-3">
        <LocationSwitcher
          locations={locations}
          currentId={currentLocationId}
        />
      </div>

      <nav aria-label={`${module.label} pages`} className="flex-1 overflow-y-auto p-2">
        {module.items.map((s) => {
          const isActive = s.key === activeItemKey;
          const Icon = s.icon;
          return (
            <Link
              key={s.key}
              href={s.href}
              aria-current={isActive ? "page" : undefined}
              className={
                "flex items-center gap-2.5 rounded px-2.5 py-2 pointer-coarse:py-3 text-sm transition-colors " +
                (isActive
                  ? "bg-ws-hover text-ws-text font-semibold"
                  : "text-ws-text-2 hover:bg-white/[0.04] hover:text-ws-text font-medium")
              }
              style={{
                borderLeft: `2px solid ${isActive ? brandColor : "transparent"}`,
                paddingLeft: 10,
              }}
            >
              <Icon className="h-[15px] w-[15px] shrink-0" />
              {s.label}
              <NavChips item={s} />
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-ws-border px-3 py-3">
        <div className="mb-2.5 min-w-0">
          <p className="truncate text-sm font-semibold text-ws-text" title={userName}>
            {userName}
          </p>
          <p
            className="truncate text-xs text-ws-text-3"
            title={userEmail ?? ""}
          >
            {userEmail}
          </p>
        </div>
        <SignOutButton dark={true} />
      </div>
    </>
  );
}

function OrgChip({
  initials,
  brandColor,
  onBrand,
  logoUrl,
  size = 30,
}: {
  initials: string;
  brandColor: string;
  onBrand: string;
  logoUrl?: string | null;
  size?: number;
}) {
  if (logoUrl) {
    return (
      <div
        style={{ width: size, height: size, background: "#fff" }}
        className="grid shrink-0 place-items-center overflow-hidden rounded"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={logoUrl}
          alt={initials}
          style={{ width: size, height: size, objectFit: "contain" }}
        />
      </div>
    );
  }
  return (
    <div
      style={{
        width: size,
        height: size,
        background: brandColor,
        color: onBrand,
        clipPath: "polygon(0 0, 100% 0, 100% 78%, 78% 100%, 0 100%)",
      }}
      className="grid shrink-0 place-items-center text-sm font-extrabold"
    >
      {initials}
    </div>
  );
}


function ModuleSheet({
  container,
  modules,
  activeModuleKey,
  activeItemKey,
  brandColor,
  onBrand,
  orgName,
  role,
  locations,
  currentLocationId,
  userName,
  userEmail,
  onClose,
}: {
  /** The shell, so the sheet keeps the staff fonts. */
  container: React.RefObject<HTMLDivElement | null>;
  modules: NavModule[];
  activeModuleKey: string;
  activeItemKey?: string;
  brandColor: string;
  onBrand: string;
  orgName: string;
  role: string;
  locations: Location[];
  currentLocationId: string;
  userName: string;
  userEmail: string | null;
  onClose: () => void;
}) {
  return (
    <Dialog.Portal container={container}>
      <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/45 print:hidden" />
      <Dialog.Popup className="fixed inset-x-0 bottom-0 z-50 max-h-[82%] overflow-y-auto rounded-t-2xl border-t border-ws-border bg-ws-card px-4 pt-2 pb-24 outline-none print:hidden">
        <div className="mx-auto my-1.5 h-1 w-9 rounded bg-ws-border-2" />
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <Dialog.Title className="text-[16px] font-bold text-ws-text">Jump to…</Dialog.Title>
            <div className="truncate text-xs uppercase tracking-[0.04em] text-ws-text-3">
              {orgName} · {role.toUpperCase()}
            </div>
          </div>
          <Dialog.Close
            aria-label="Close menu"
            className="-mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-ws-text-2"
          >
            <X className="h-5 w-5" />
          </Dialog.Close>
        </div>

        {/* Branch switcher — the desktop context pane has one; mobile gets it
            here so it stays reachable on small screens. */}
        {locations.length > 1 && (
          <div className="mb-1 mt-1">
            <div className="mb-1.5 text-xs uppercase tracking-[0.04em] text-ws-text-3">
              Branch
            </div>
            <LocationSwitcher locations={locations} currentId={currentLocationId} />
          </div>
        )}
        <nav aria-label="All pages">
        {modules.map((m) => {
          const Icon = m.icon;
          return (
            <div key={m.key} className="mt-3">
              <div className="flex items-center gap-2 px-1.5 py-1.5">
                <Icon
                  className="h-[14px] w-[14px]"
                  style={{ color: m.key === activeModuleKey ? brandColor : "var(--color-ws-text-2)" }}
                />
                <h3 className="text-xs uppercase tracking-[0.04em] text-ws-text-3">
                  {m.label}
                </h3>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {m.items.map((s) => {
                  const SIcon = s.icon;
                  const isActive = m.key === activeModuleKey && s.key === activeItemKey;
                  return (
                    <Link
                      key={s.key}
                      href={s.href}
                      onClick={onClose}
                      aria-current={isActive ? "page" : undefined}
                      className="flex items-center gap-2 rounded-lg px-3 py-3 text-sm"
                      style={
                        isActive
                          ? { background: brandColor, color: onBrand, fontWeight: 700 }
                          : { background: "var(--color-ws-hover)", color: "var(--color-ws-text)", fontWeight: 500 }
                      }
                    >
                      <SIcon className="h-[14px] w-[14px]" />
                      <span className="flex-1">{s.label}</span>
                      <NavChips item={s} />
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
        </nav>

        <div className="mt-5 border-t border-ws-border pt-4">
          <div className="mb-3">
            <p className="truncate text-sm font-semibold text-ws-text">{userName}</p>
            {userEmail && (
              <p className="truncate text-xs text-ws-text-3">{userEmail}</p>
            )}
          </div>
          <SignOutButton dark={true} />
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  );
}
