"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "@base-ui/react/dialog";
import {
  Search,
  User,
  Car,
  Receipt,
  Wrench,
  CalendarDays,
  FileText,
  CornerDownLeft,
  CalendarPlus,
  UserPlus,
  Settings,
  X,
  type LucideIcon,
} from "lucide-react";
import { globalSearch, type SearchHit, type SearchResults } from "@/app/staff/search-actions";
import { trySave } from "@/lib/try-save";

// Create-verbs (UX review F16): the palette also creates, not just finds.
// navKey ties each action to the staff-modules nav item key so the palette
// offers exactly what the nav shows this user (permissions applied upstream
// in StaffShell via filterModulesForRole).
type PaletteAction = { label: string; href: string; icon: LucideIcon; navKey: string };

const ACTIONS: PaletteAction[] = [
  { label: "New booking", href: "/staff/bookings/new", icon: CalendarPlus, navKey: "bookings" },
  { label: "New job", href: "/staff/jobs/new", icon: Wrench, navKey: "jobs" },
  { label: "New quote", href: "/staff/quotes/new", icon: FileText, navKey: "quotes" },
  { label: "New customer", href: "/staff/customers/new", icon: UserPlus, navKey: "customers" },
  { label: "Go to settings", href: "/staff/settings", icon: Settings, navKey: "settings" },
];

// "new b" → "New booking": the whole label, or any word of it, starts with
// the query. Actions stay reachable while typing without stealing the list
// from real search hits.
function actionMatches(label: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const l = label.toLowerCase();
  return l.startsWith(q) || l.split(/\s+/).some((w) => w.startsWith(q));
}

const OPEN_EVENT = "staff:open-command-palette";
const LIST_ID = "search-results";
const optionId = (i: number) => `search-result-${i}`;

/** Open the palette from anywhere (e.g. the mobile header search button). */
export function openCommandPalette() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

const EMPTY: SearchResults = {
  customers: [],
  vehicles: [],
  jobs: [],
  bookings: [],
  quotes: [],
  invoices: [],
};

// Cmd/Ctrl+K global search across customers, registrations, jobs, bookings,
// quotes and invoices. Front-desk flow: phone rings → type the reg or a name
// → Enter → record.
export function CommandPalette({
  allowedNavKeys,
  container,
}: {
  allowedNavKeys?: string[];
  /** The shell, so the search box keeps the staff fonts. */
  container?: React.RefObject<HTMLDivElement | null>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults>(EMPTY);
  const [failed, setFailed] = useState(false);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeq = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // Open with a clean slate every time.
  const openFresh = useCallback(() => {
    setQuery("");
    setResults(EMPTY);
    setSelected(0);
    setSearching(false);
    setOpen(true);
  }, []);

  // Open via keyboard shortcut or the custom event (mobile button).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => {
          if (o) return false;
          // Reset synchronously alongside opening.
          setQuery("");
          setResults(EMPTY);
          setSelected(0);
          setSearching(false);
          return true;
        });
      }
    };
    const onOpen = () => openFresh();
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, [openFresh]);

  const runSearch = useCallback((q: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setSelected(0); // action list re-narrows with every keystroke
    if (q.trim().length < 2) {
      setResults(EMPTY);
      setSearching(false);
      return;
    }
    setSearching(true);
    debounceRef.current = setTimeout(async () => {
      const seq = ++requestSeq.current;
      try {
        const res = await trySave(() => globalSearch(q));
        if (seq === requestSeq.current) {
          setResults("error" in res ? EMPTY : res);
          setFailed("error" in res);
          setSelected(0);
        }
      } finally {
        if (seq === requestSeq.current) setSearching(false);
      }
    }, 200);
  }, []);

  // Actions this user may see (nav-gated), narrowed by the query. On an empty
  // query all of them show; while typing they stay reachable via prefix match.
  const visibleActions = useMemo(() => {
    const allowed = allowedNavKeys
      ? ACTIONS.filter((a) => allowedNavKeys.includes(a.navKey))
      : ACTIONS;
    return allowed.filter((a) => actionMatches(a.label, query));
  }, [allowedNavKeys, query]);

  // Flat list across groups for keyboard navigation — actions first, then
  // search hits, one continuous arrow-key sequence.
  const groups: { label: string; icon: typeof User; hits: SearchHit[] }[] = [
    { label: "Customers", icon: User, hits: results.customers },
    { label: "Vehicles", icon: Car, hits: results.vehicles },
    { label: "Jobs", icon: Wrench, hits: results.jobs },
    { label: "Bookings", icon: CalendarDays, hits: results.bookings },
    { label: "Quotes", icon: FileText, hits: results.quotes },
    { label: "Invoices", icon: Receipt, hits: results.invoices },
  ].filter((g) => g.hits.length > 0);
  const searchFlat = groups.flatMap((g) => g.hits);
  const flat: { href: string }[] = [...visibleActions, ...searchFlat];

  const navigate = useCallback(
    (hit: { href: string } | undefined) => {
      if (!hit) return;
      setOpen(false);
      router.push(hit.href);
    },
    [router],
  );

  const message =
    query.trim().length < 2
      ? "Type at least 2 characters — customers, regs, jobs, bookings, quotes, invoices."
      : searching && searchFlat.length === 0
        ? "Searching…"
        : failed
          ? "The search didn't work. Check your signal and type it again."
          : flat.length === 0
            ? `No matches for “${query}”.`
            : null;

  // Focus stays in the input, so the browser won't scroll to the selected result.
  function select(i: number) {
    setSelected(i);
    document.getElementById(optionId(i))?.scrollIntoView({ block: "nearest" });
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal container={container}>
        <Dialog.Backdrop className="fixed inset-0 z-[60] bg-black/50 print:hidden" />
        <Dialog.Popup
          aria-label="Search"
          initialFocus={inputRef}
          className="fixed z-[60] outline-none print:hidden left-1/2 top-[12%] w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl border border-ws-border bg-ws-card text-ws-text shadow-2xl"
        >
          {/* Input row */}
          <div className="flex items-center gap-2.5 border-b border-ws-border px-4 py-3">
            <Search className="h-4 w-4 shrink-0 text-ws-text-3" />
            <input
              ref={inputRef}
              role="combobox"
              aria-label="Search"
              aria-autocomplete="list"
              aria-expanded={flat.length > 0}
              aria-controls={flat.length > 0 ? LIST_ID : undefined}
              aria-activedescendant={flat.length > 0 ? optionId(selected) : undefined}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                runSearch(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  select(Math.max(Math.min(selected + 1, flat.length - 1), 0));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  select(Math.max(selected - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  navigate(flat[selected]);
                }
              }}
              placeholder="Search name, reg, phone, job, booking, quote, invoice №…"
              className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-ws-text-3"
            />
            <Dialog.Close
              aria-label="Close search"
              className="-mr-1 grid shrink-0 place-items-center rounded text-ws-text-3 hover:text-ws-text pointer-coarse:-my-2 pointer-coarse:-mr-3 pointer-coarse:h-11 pointer-coarse:w-11"
            >
              <kbd className="hidden rounded border border-ws-border px-1.5 py-0.5 text-xs sm:block">ESC</kbd>
              <X className="h-5 w-5 sm:hidden" />
            </Dialog.Close>
          </div>

          {/* Results */}
          <div className="p-2">
            {flat.length > 0 && (
              <div id={LIST_ID} role="listbox" aria-label="Search results" className="max-h-[55vh] overflow-y-auto">
                {/* Create-verbs — styled exactly like a result group, keyboard
                    indices 0..n-1 so Cmd+K → Enter fires the first action. */}
                {visibleActions.length > 0 && (
                  <ResultGroup label="Actions" icon={CornerDownLeft}>
                    {visibleActions.map((action, i) => (
                      <ResultRow
                        key={action.href}
                        index={i}
                        selected={i === selected}
                        onPoint={setSelected}
                        onPick={() => navigate(action)}
                      >
                        <action.icon className="h-4 w-4 shrink-0 text-ws-text-2" />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">{action.label}</span>
                      </ResultRow>
                    ))}
                  </ResultGroup>
                )}
                {groups.map((g) => {
                  // Index offset of this group's first item in the flat list.
                  const offset = flat.indexOf(g.hits[0]);
                  return (
                    <ResultGroup key={g.label} label={g.label} icon={g.icon}>
                      {g.hits.map((hit, i) => (
                        <ResultRow
                          key={`${hit.href}-${i}`}
                          index={offset + i}
                          selected={offset + i === selected}
                          onPoint={setSelected}
                          onPick={() => navigate(hit)}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-medium">{hit.title}</span>
                              {hit.badge && (
                                <span className="shrink-0 rounded bg-ws-hover px-1.5 py-0.5 font-mono text-xs">
                                  {hit.badge}
                                </span>
                              )}
                            </div>
                            {hit.subtitle && (
                              <div className="truncate text-xs text-ws-text-2">{hit.subtitle}</div>
                            )}
                          </div>
                        </ResultRow>
                      ))}
                    </ResultGroup>
                  );
                })}
              </div>
            )}
            {/* Always here, so a screen reader hears it change. */}
            <p role="status" className={message ? "px-3 py-6 text-center text-sm text-ws-text-3" : "sr-only"}>
              {message ?? `${searchFlat.length} result${searchFlat.length === 1 ? "" : "s"}`}
            </p>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ResultGroup({ label, icon: Icon, children }: { label: string; icon: LucideIcon; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="mb-1">
      <div aria-hidden="true" className="flex items-center gap-1.5 px-3 pb-1 pt-2">
        <Icon className="h-3 w-3 text-ws-text-3" />
        <span className="text-xs uppercase tracking-[0.04em] text-ws-text-3">{label}</span>
      </div>
      {children}
    </div>
  );
}

// Focus stays in the input, so a row is never a Tab stop.
function ResultRow({
  index,
  selected,
  onPoint,
  onPick,
  children,
}: {
  index: number;
  selected: boolean;
  onPoint: (index: number) => void;
  onPick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="option"
      id={optionId(index)}
      aria-selected={selected}
      tabIndex={-1}
      onClick={onPick}
      // Not mouseenter: that also fires when the arrow keys scroll the list under a still mouse.
      onMouseMove={() => onPoint(index)}
      className={"flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left " + (selected ? "bg-ws-hover" : "")}
    >
      {children}
      {selected && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-ws-text-3" />}
    </button>
  );
}
