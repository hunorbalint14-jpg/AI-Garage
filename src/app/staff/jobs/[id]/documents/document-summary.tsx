"use client";

import { AlertTriangle, Sparkles } from "lucide-react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { normalizeRegistration } from "@/lib/registration";
import { SUMMARY_ERROR_TEXT, canRetrySummary, type SummaryState } from "@/lib/job-documents-shared";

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

export function DocumentSummaryPanel({
  state,
  href,
  jobRegistration,
  disabled,
  onSummarise,
}: {
  state: SummaryState;
  href: string;
  jobRegistration: string | null;
  disabled: boolean;
  onSummarise: () => void;
}) {
  const button = (label: string) => (
    <button
      type="button"
      onClick={onSummarise}
      disabled={disabled}
      className="text-xs font-medium underline underline-offset-2 hover:text-foreground disabled:opacity-50"
    >
      {label}
    </button>
  );

  if (state.status === "none") return <div className="text-muted-foreground">{button("Summarise")}</div>;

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
        {canRetrySummary(state.error) && button("Try again")}
      </p>
    );
  }

  const { summary } = state;
  const otherVehicle =
    summary.registration && jobRegistration && plate(summary.registration) !== plate(jobRegistration);
  const amounts = summary.amounts.map((a) => ({ text: [a.label, a.amount].filter(Boolean).join(": "), page: a.page }));
  const dates = summary.dates.map((d) => ({ text: [d.label, d.date].filter(Boolean).join(": "), page: d.page }));
  const hasDetails = [summary.keyPoints, summary.recommendedWork, amounts, dates].some((l) => l.length > 0);

  return (
    <div className="flex flex-col gap-2 rounded-md bg-muted/40 p-3 text-sm">
      {otherVehicle && (
        <p role="alert" className="flex items-start gap-1.5 text-ws-amber">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            This PDF is for {summary.registration}, but the job is for {jobRegistration}. Check it&apos;s on the right job.
          </span>
        </p>
      )}
      <p className="font-medium">{summary.documentType}</p>
      <p>{summary.summary}</p>
      {hasDetails && (
        <details>
          <summary className="cursor-pointer text-xs font-medium">Key points, amounts and dates</summary>
          <div className="mt-2 flex flex-col gap-3">
            <Section title="Key points" items={summary.keyPoints} href={href} />
            <Section title="Recommended work" items={summary.recommendedWork} href={href} />
            <Section title="Amounts" items={amounts} href={href} />
            <Section title="Dates" items={dates} href={href} />
          </div>
        </details>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <Sparkles className="h-3 w-3" aria-hidden /> Written by AI. Check it against the PDF.
        </span>
        {button("Summarise again")}
      </div>
    </div>
  );
}

// Printed plates vary ("AB19-CDE"), so compare letters and digits only.
const plate = (reg: string) => normalizeRegistration(reg).replace(/[^A-Z0-9]/g, "");
