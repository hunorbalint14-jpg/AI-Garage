/** Shown in place of a list that didn't load, so it can't be mistaken for an empty one. */
export function LoadFailed({ what }: { what: string }) {
  return (
    <p role="alert" className="rounded-lg border border-ws-red-border p-8 text-center text-sm text-ws-red">
      {what} couldn&apos;t be loaded. Refresh the page to try again.
    </p>
  );
}
