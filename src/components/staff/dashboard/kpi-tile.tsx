import Link from "next/link";

/** One figure that opens the list behind it. */
export function KpiTile({
  label,
  value,
  note,
  alert,
  href,
}: {
  label: string;
  value: string;
  note: string;
  alert?: boolean;
  href: string;
}) {
  return (
    <Link href={href} className="block bg-card px-5 py-[18px] no-underline transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="mt-1.5 text-[26px] font-semibold tracking-[-0.01em] text-foreground tabular-nums">
        {value}
      </div>
      <div className={`mt-0.5 text-xs ${alert ? "text-[#ff5b5b]" : "text-muted-foreground"}`}>{note}</div>
    </Link>
  );
}
