"use client";

import { useEffect, useId, useRef, useState } from "react";
import { pickAddress, searchAddresses } from "@/app/address-actions";
import type { AddressSuggestion, FoundAddress } from "@/lib/address-lookup";
import { normalizePostcode } from "@/lib/visits";

type Props = Omit<React.ComponentProps<"input">, "value" | "onChange"> & {
  value: string;
  onValueChange: (value: string) => void;
  /** The branch being booked, which decides whether addresses are suggested. */
  locationId: string;
  /** What's in the postcode box. Once it's complete, a house number is enough to find an address there. */
  postcode: string;
  /** postcode is empty if it isn't known. */
  onPick: (address: FoundAddress) => void;
};

/** An address box that suggests UK addresses. It stays a plain text box if the lookup is off or finds nothing. */
export function AddressInput({ value, onValueChange, locationId, postcode, onPick, ...input }: Props) {
  const listId = useId();
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [active, setActive] = useState(-1);
  const session = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(0);
  const off = useRef(false);
  const near = useRef(false);
  const picking = useRef(false);
  useEffect(() => () => clearTimeout(timer.current), []);

  function close() {
    latest.current++;
    clearTimeout(timer.current);
    setSuggestions([]);
    setActive(-1);
  }

  function search(text: string) {
    clearTimeout(timer.current);
    if (off.current || text.length < (normalizePostcode(postcode) ? 1 : 4)) return close();
    const turn = ++latest.current;
    timer.current = setTimeout(async () => {
      const found = await searchAddresses(locationId, text, session.current, postcode).catch(() => null);
      off.current = !found;
      session.current = found?.session ?? null;
      if (turn !== latest.current) return;
      near.current = !!found?.near;
      setSuggestions(found?.suggestions ?? []);
      setActive(-1);
    }, 300);
  }

  async function pick({ id, text }: AddressSuggestion) {
    const token = session.current;
    close();
    session.current = null;
    const turn = latest.current;
    picking.current = true;
    const found = token ? await pickAddress(locationId, id, token).catch(() => null) : null;
    picking.current = false;
    if (turn !== latest.current) return;
    // Google doesn't know every postcode. The one typed is right if the address was found there.
    onPick({ line: found?.line || text, postcode: found?.postcode || (near.current ? normalizePostcode(postcode)! : "") });
  }

  const open = suggestions.length > 0;
  return (
    <div className="relative">
      <input
        {...input}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        value={value}
        onChange={(e) => {
          onValueChange(e.target.value);
          search(e.target.value.trim());
        }}
        // Moving on mustn't lose an address that's still being fetched.
        onBlur={() => !picking.current && close()}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === "ArrowDown") setActive((active + 1) % suggestions.length);
          else if (e.key === "ArrowUp") setActive((active <= 0 ? suggestions.length : active) - 1);
          else if (e.key === "Enter" && active >= 0) void pick(suggestions[active]);
          else if (e.key === "Escape") close();
          else return;
          e.preventDefault();
        }}
      />
      <div
        hidden={!open}
        // Keeps the focus in the box, so a tap isn't lost to the blur.
        onMouseDown={(e) => e.preventDefault()}
        className="absolute z-20 mt-1 w-full overflow-hidden rounded-md border border-slate-300 bg-white text-sm text-slate-900 shadow-lg dark:border-white/25 dark:bg-background dark:text-foreground"
      >
        <ul id={listId} role="listbox" aria-label="Addresses" className="max-h-64 overflow-auto py-1">
          {suggestions.map((s, i) => (
            <li
              key={s.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onClick={() => void pick(s)}
              className="cursor-pointer px-3 py-2 hover:bg-slate-100 aria-selected:bg-slate-100 dark:hover:bg-muted dark:aria-selected:bg-muted"
            >
              {s.text}
            </li>
          ))}
        </ul>
        {/* Google's terms: shown with its suggestions, spelled like this and at least 12px. */}
        <p translate="no" className="border-t border-slate-200 px-3 py-1.5 text-right text-xs text-[#5e5e5e] dark:border-white/15 dark:text-white">
          Google Maps
        </p>
      </div>
    </div>
  );
}
