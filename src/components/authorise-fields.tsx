/** The typed name and tick that authorise work, the same on every page a customer approves from. */
export function AuthoriseFields({
  work,
  name,
  onName,
  ticked,
  onTicked,
  disabled,
}: {
  /** What is being authorised, e.g. "this work at the total shown". */
  work: string;
  name: string;
  onName: (name: string) => void;
  ticked: boolean;
  onTicked: (ticked: boolean) => void;
  disabled: boolean;
}) {
  return (
    <>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Your full name
        <input
          value={name}
          onChange={(e) => onName(e.target.value)}
          autoComplete="name"
          className="w-full rounded-lg border px-3 py-2.5 text-base font-normal sm:text-sm"
          disabled={disabled}
        />
      </label>
      <label className="flex cursor-pointer items-start gap-3 py-1 text-sm text-gray-300">
        <input
          type="checkbox"
          checked={ticked}
          onChange={(e) => onTicked(e.target.checked)}
          className="mt-0.5 h-5 w-5 shrink-0"
          disabled={disabled}
        />
        <span>
          I authorise {work}. My name, the date and time, and my device details are recorded with this authorisation.
        </span>
      </label>
    </>
  );
}

/** What still has to be filled in before work can be authorised, or null. */
export function authoriseError(name: string, ticked: boolean): string | null {
  if (!name.trim()) return "Type your full name to authorise the work.";
  if (!ticked) return "Tick the box above to authorise the work.";
  return null;
}
