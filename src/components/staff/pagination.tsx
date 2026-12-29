import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";

// Shared prev/next pagination footer for staff list pages. Server-rendered
// links (not buttons) so pagination works without JS and composes with any
// other query params via `extraParams`.
export function Pagination({
  page,
  pageSize,
  totalCount,
  basePath,
  extraParams = "",
}: {
  page: number;
  pageSize: number;
  totalCount: number;
  basePath: string;
  extraParams?: string;
}) {
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, totalCount);
  const base = "inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 pointer-coarse:min-h-11 text-sm";
  const href = (p: number) => `${basePath}?page=${p}${extraParams ? `&${extraParams}` : ""}`;

  // With nowhere to go it is plain text: a link that only looks off still opens from the keyboard.
  const step = (p: number, label: React.ReactNode) =>
    p >= 1 && p <= totalPages ? (
      <Link href={href(p)} className={`${base} hover:bg-muted`}>
        {label}
      </Link>
    ) : (
      <span className={`${base} text-muted-foreground/50`}>{label}</span>
    );

  return (
    <nav aria-label="Pages" className="flex items-center justify-between">
      <p className="text-xs text-muted-foreground">
        {from}–{to} of {totalCount}
      </p>
      <div className="flex gap-2">
        {step(page - 1, <><ChevronLeft className="h-3.5 w-3.5" /> Previous</>)}
        {step(page + 1, <>Next <ChevronRight className="h-3.5 w-3.5" /></>)}
      </div>
    </nav>
  );
}
