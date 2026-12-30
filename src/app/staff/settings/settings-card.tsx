// One look for every card on the Settings pages. `onEdit` runs when something in the
// card is changed: use it to clear an old "Saved".
export function SettingsCard({
  title,
  id,
  badge,
  onEdit,
  children,
}: {
  title: React.ReactNode;
  id?: string;
  badge?: React.ReactNode;
  onEdit?: () => void;
  children: React.ReactNode;
}) {
  return (
    <section id={id} onChange={onEdit} className="flex scroll-mt-4 flex-col gap-3 rounded-lg border p-4 sm:p-5">
      <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
        {title}
        {badge && <span className="whitespace-nowrap">{badge}</span>}
      </h2>
      {children}
    </section>
  );
}

// What happened after a save. Always in the page, so a screen reader reads it out.
export function SaveResult({ info, error }: { info?: string | null; error?: string | null }) {
  return (
    <div aria-live="polite" className="text-sm">
      {error ? <p className="text-ws-red">{error}</p> : info ? <p className="text-ws-green">{info}</p> : null}
    </div>
  );
}

/** A small icon button, big enough for a thumb on a phone. */
export const ICON_BUTTON =
  "grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 sm:size-8";
