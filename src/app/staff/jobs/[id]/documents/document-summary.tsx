"use client";

import { useState } from "react";
import { AlertTriangle, ChevronDown, Sparkles } from "lucide-react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { normalizeRegistration } from "@/lib/registration";
import { SUMMARY_ERROR_TEXT, canRetrySummary, type DocumentSummary, type SummaryState } from "@/lib/job-documents-shared";

function PageLink({ href, page }: { href: string; page: number | null }) {
  if (page === null) return null;
  return (
    <a
      href={`${href}#page=${page}`}
      target="_blank"
      rel="noopener noreferrer"
      className="ml-1.5 whitespace-nowrap text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
    >
      page {page}
    </a>
  );
}

function Section({
  title,
  items,
  href,
}: {
  title: string;
  items: { text: string; page: number | null }[];
  href: string;
}) {
  if (items.length === 0) return null;
  return (
    <div>
      <h3 className="text-xs font-semibold">{title}</h3>
      <ul className="mt-1 list-disc space-y-1 pl-4">
        {items.map((item, i) => (
          <li key={i}>
            {item.text}
            <PageLink href={href} page={item.page} />
          </li>
        ))}
      </ul>
    </div>
  );
}

// One line per document until it's opened, so a job with several PDFs stays
// short. The wrong-vehicle warning is the exception: it always shows.
export function DocumentSummaryPanel({
  state,
  href,
  jobRegistration,
  disabled,
  startOpen,
  onRetry,
}: {
  state: SummaryState;
  href: string;
  jobRegistration: string | null;
  disabled: boolean;
  startOpen: boolean;
  onRetry: () => void;
}) {
  if (state.status === "none") return null;

  if (state.status === "pending") {
    return (
      <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <AigSpinner /> Summarising. You can leave this page.
      </p>
    );
  }

  if (state.status === "failed") {
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        {SUMMARY_ERROR_TEXT[state.error]} The PDF itself is saved.
        {canRetrySummary(state.error) && (
          <button
            type="button"
            onClick={onRetry}
            disabled={disabled}
            className="font-medium underline underline-offset-2 hover:text-foreground disabled:opacity-50"
          >
            Try again
          </button>
        )}
      </p>
    );
  }

  return <ReadySummary summary={state.summary} href={href} jobRegistration={jobRegistration} startOpen={startOpen} />;
}

function ReadySummary({
  summary,
  href,
  jobRegistration,
  startOpen,
}: {
  summary: DocumentSummary;
  href: string;
  jobRegistration: string | null;
  startOpen: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const otherVehicle =
    summary.registration && jobRegistration && plate(summary.registration) !== plate(jobRegistration);
  const amounts = summary.amounts.map((a) => ({ text: [a.label, a.amount].filter(Boolean).join(": "), page: a.page }));
  const dates = summary.dates.map((d) => ({ text: [d.label, d.date].filter(Boolean).join(": "), page: d.page }));

  return (
    <div className="flex flex-col gap-2 text-sm">
      {otherVehicle && (
        <p role="alert" className="flex items-start gap-1.5 text-ws-amber">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            This PDF is for {summary.registration}, but the job is for {jobRegistration}. Check it&apos;s on the right job.
          </span>
        </p>
      )}
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="rounded-md bg-muted/40">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium">{summary.documentType}</span>
            {!open && <span className="text-muted-foreground"> · {summary.summary}</span>}
          </span>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
            aria-hidden
          />
        </summary>
        <div className="flex flex-col gap-3 px-3 pb-3">
          <p>{summary.summary}</p>
          <Section title="Key points" items={summary.keyPoints} href={href} />
          <Section title="Recommended work" items={summary.recommendedWork} href={href} />
          <Section title="Amounts" items={amounts} href={href} />
          <Section title="Dates" items={dates} href={href} />
          <p className="text-xs text-muted-foreground">Written by AI. Check it against the PDF.</p>
        </div>
      </details>
    </div>
  );
}

// Printed plates vary ("AB19-CDE"), so compare letters and digits only.
const plate = (reg: string) => normalizeRegistration(reg).replace(/[^A-Z0-9]/g, "");
