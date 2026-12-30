"use client";

import Link from "next/link";
import { SETTINGS_TABS, type SettingsTabKey } from "./tabs";

// Runs when a tab becomes the open one, so it isn't left off the screen's edge. Moves only
// the row: scrollIntoView would also pull the page back up under someone already scrolling.
function scrollIntoRow(tab: HTMLAnchorElement | null) {
  const row = tab?.parentElement;
  if (tab && row) row.scrollLeft += tab.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - tab.clientWidth) / 2;
}

// One row that scrolls sideways on a phone. The open tab comes from the page's ?tab=
// param, so each tab is a plain link.
export function SettingsTabs({ active }: { active: SettingsTabKey }) {
  return (
    <nav aria-label="Settings pages" className="flex gap-x-1 overflow-x-auto border-b">
      {SETTINGS_TABS.map((t) => {
        const isActive = t.key === active;
        return (
          <Link
            key={t.key}
            href={`/staff/settings?tab=${t.key}`}
            ref={isActive ? scrollIntoRow : undefined}
            aria-current={isActive ? "page" : undefined}
            className={`flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-3 focus-visible:-outline-offset-2 text-sm font-medium transition-colors ${
              isActive
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
