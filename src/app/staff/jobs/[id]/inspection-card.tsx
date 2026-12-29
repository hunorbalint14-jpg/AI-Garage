import Link from "next/link";
import { ClipboardCheck } from "lucide-react";
import type { createAdminClient } from "@/lib/supabase/admin";
import { VERDICTS, type Verdict } from "@/lib/pre-purchase";

// Job-card entry for the eVHC flow (#497): start a check, or the RAG summary
// strip once one exists. Server component — data comes from the page.

export type InspectionSummary = {
  id: string;
  status: string;
  red: number;
  amber: number;
  green: number;
  unchecked: number;
  viewedCount: number;
  quoteStatus: string | null;
  verdict: Verdict | null;
} | null;

export async function inspectionSummary(
  admin: ReturnType<typeof createAdminClient>,
  jobId: string,
): Promise<InspectionSummary> {
  const { data } = await admin
    .from("inspections")
    .select("id, status, viewed_count, quote_id, verdict, items:inspection_items(rag)")
    .eq("job_id", jobId)
    .maybeSingle();
  const row = data as unknown as {
    id: string;
    status: string;
    viewed_count: number;
    quote_id: string | null;
    verdict: Verdict | null;
    items: { rag: string }[];
  } | null;
  if (!row) return null;

  let quoteStatus: string | null = null;
  if (row.quote_id) {
    const { data: q } = await admin.from("quotes").select("status").eq("id", row.quote_id).maybeSingle();
    quoteStatus = (q as { status: string } | null)?.status ?? null;
  }

  const count = (rag: string) => row.items.filter((i) => i.rag === rag).length;
  return {
    id: row.id,
    status: row.status,
    red: count("red"),
    amber: count("amber"),
    green: count("green"),
    unchecked: count("not_checked"),
    viewedCount: row.viewed_count ?? 0,
    quoteStatus,
    verdict: row.verdict,
  };
}

const STATUS_LABEL: Record<string, string> = {
  draft: "Started",
  in_progress: "In progress",
  complete: "Complete",
  sent: "Sent to customer",
};

export function InspectionCard({ jobId, summary, prePurchase }: { jobId: string; summary: InspectionSummary; prePurchase: boolean }) {
  return (
    <section className="rounded-lg border p-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <ClipboardCheck className="h-5 w-5 shrink-0 text-muted-foreground" />
        <div>
          <h2 className="text-sm font-semibold">
            {prePurchase ? "Pre-purchase inspection" : "Vehicle health check"}
            <span className="ml-2 rounded border border-ws-amber-border bg-ws-amber-bg px-1 py-px align-middle text-xs tracking-[0.04em] text-ws-amber">
              BETA
            </span>
          </h2>
          {summary ? (
            <p className="text-xs tabular-nums text-muted-foreground mt-0.5">
              {STATUS_LABEL[summary.status] ?? summary.status} ·{" "}
              <span className="text-ws-red font-semibold">{summary.red} red</span>
              {" · "}
              <span className="text-ws-amber font-semibold">{summary.amber} amber</span>
              {" · "}
              <span className="text-ws-green font-semibold">{summary.green} green</span>
              {summary.unchecked > 0 && <> · {summary.unchecked} unchecked</>}
              {summary.verdict && <> · {VERDICTS[summary.verdict].label}</>}
              {summary.status === "sent" && (
                <> · {summary.viewedCount > 0 ? `viewed ${summary.viewedCount}×` : "not viewed yet"}</>
              )}
              {summary.quoteStatus === "approved" && <> · <span className="text-ws-green font-semibold">work approved</span></>}
              {summary.quoteStatus === "approved_after_close" && <> · <span className="text-ws-green font-semibold">approved (job closed)</span></>}
              {summary.quoteStatus === "declined" && <> · <span className="text-ws-red font-semibold">work declined</span></>}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground mt-0.5">
              {prePurchase
                ? "The customer is thinking of buying this car. Check it, choose an overall result and send them the report."
                : "Mark each item OK, Advise or Urgent, with photos. The customer can approve the repairs one by one."}
            </p>
          )}
        </div>
      </div>
      <Link
        href={`/staff/jobs/${jobId}/inspection`}
        className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted/40"
      >
        {summary ? (summary.status === "complete" || summary.status === "sent" ? "View check" : "Continue check") : "Start check"}
      </Link>
    </section>
  );
}
