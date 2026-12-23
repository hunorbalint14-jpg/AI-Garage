import type { createAdminClient } from "@/lib/supabase/admin";
import type { DocumentSummary, JobDocument, SummaryError, SummaryState } from "@/lib/job-documents-shared";

// Storage and lookup helpers for PDFs on a job card. Same model as inspection
// photos: private bucket, signed PUT straight from the browser (server-action
// bodies are too small for files), short-lived signed reads.

export const JOB_DOCUMENT_BUCKET = "job-documents";

// Signed upload URLs last two hours, so an older 'uploading' row is abandoned.
const ABANDONED_AFTER_MS = 3 * 60 * 60 * 1000;
const REMOVE_BATCH = 100;

// Longer than a summary can take. A run older than this was cut off, for
// example by a deployment, and can be started again.
const SUMMARY_STALE_MS = 5 * 60 * 1000;

type Admin = ReturnType<typeof createAdminClient>;

export function jobDocumentPath(locationId: string, jobId: string, documentId: string): string {
  return `${locationId}/${jobId}/${documentId}.pdf`;
}

// The browser's filename, made safe to store and show: no folders, no control
// characters, bounded length.
export function cleanFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // Cc = control characters, Cf = invisible ones such as right-to-left override.
  const cleaned = base.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  if (!cleaned) return "document.pdf";
  if (cleaned.length <= 150) return cleaned;
  return `${cleaned.replace(/\.pdf$/i, "").slice(0, 146)}.pdf`;
}

// The type the browser sends is only a claim. PDF readers accept the header
// anywhere in the first 1024 bytes, so look there rather than only at byte 0.
export function looksLikePdf(bytes: Uint8Array): boolean {
  return new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-");
}

type SummaryColumns = {
  summary: DocumentSummary | null;
  summary_status: "pending" | "ready" | "failed" | null;
  summary_error: SummaryError | null;
  summary_started_at: string | null;
};

export function summaryState(row: SummaryColumns, now = Date.now()): SummaryState {
  if (row.summary_status === "ready" && row.summary) return { status: "ready", summary: row.summary };
  if (row.summary_status === "failed") return { status: "failed", error: row.summary_error ?? "unavailable" };
  if (row.summary_status === "pending") {
    const running = row.summary_started_at && now - Date.parse(row.summary_started_at) < SUMMARY_STALE_MS;
    return running ? { status: "pending" } : { status: "failed", error: "unavailable" };
  }
  return { status: "none" };
}

export async function listJobDocuments(admin: Admin, jobId: string): Promise<JobDocument[]> {
  const { data, error } = await admin
    .from("job_documents")
    .select("id, filename, size_bytes, created_at, summary, summary_status, summary_error, summary_started_at")
    .eq("job_id", jobId)
    .eq("status", "ready")
    .order("created_at", { ascending: false });
  if (error) console.error("[job-documents] list failed", { jobId, error: error.message });
  return ((data ?? []) as (Omit<JobDocument, "summaryState"> & SummaryColumns)[]).map((row) => ({
    id: row.id,
    filename: row.filename,
    size_bytes: row.size_bytes,
    created_at: row.created_at,
    summaryState: summaryState(row),
  }));
}

export type DocumentScope =
  | { documentId: string }
  | { jobId: string }
  | { abandonedOnJob: string }
  | { customerId: string }
  | { demoLocationIds: string[] };

// Removes the stored files, then their rows. Deleting a job cascades to the
// rows but never to storage, so callers must run this BEFORE deleting a job or
// customer: afterwards nothing records where the files are. Files go first, so
// a storage failure leaves the rows in place and the call can be repeated.
export async function removeJobDocuments(
  admin: Admin,
  scope: DocumentScope,
): Promise<{ error: string } | { removed: number }> {
  let removed = 0;
  for (;;) {
    let query = admin
      .from("job_documents")
      .select("id, storage_path, job:jobs!inner(customer_id, is_demo)")
      .limit(REMOVE_BATCH);
    if ("documentId" in scope) query = query.eq("id", scope.documentId);
    else if ("jobId" in scope) query = query.eq("job_id", scope.jobId);
    else if ("customerId" in scope) query = query.eq("job.customer_id", scope.customerId);
    else if ("demoLocationIds" in scope) {
      if (scope.demoLocationIds.length === 0) return { removed };
      query = query.in("location_id", scope.demoLocationIds).eq("job.is_demo", true);
    } else {
      query = query
        .eq("job_id", scope.abandonedOnJob)
        .eq("status", "uploading")
        .lt("created_at", new Date(Date.now() - ABANDONED_AFTER_MS).toISOString());
    }

    const { data, error } = await query;
    if (error) return { error: error.message };
    const rows = (data ?? []) as unknown as { id: string; storage_path: string }[];
    if (rows.length === 0) return { removed };

    const { error: storageError } = await admin.storage
      .from(JOB_DOCUMENT_BUCKET)
      .remove(rows.map((r) => r.storage_path));
    if (storageError) return { error: storageError.message };

    const { error: deleteError } = await admin
      .from("job_documents")
      .delete()
      .in("id", rows.map((r) => r.id));
    if (deleteError) return { error: deleteError.message };
    removed += rows.length;
    if (rows.length < REMOVE_BATCH) return { removed };
  }
}

// Marks a document as being summarised. Returns null if it already has a
// summary or a run is under way: the PDF never changes, so the garage pays for
// one summary however many staff open it.
export async function claimSummary(admin: Admin, documentId: string): Promise<string | null> {
  const startedAt = new Date().toISOString();
  const staleBefore = new Date(Date.now() - SUMMARY_STALE_MS).toISOString();
  const { data, error } = await admin
    .from("job_documents")
    .update({ summary_status: "pending", summary_error: null, summary_started_at: startedAt })
    .eq("id", documentId)
    .eq("status", "ready")
    .or(
      `summary_status.is.null,summary_status.eq.failed,and(summary_status.eq.pending,summary_started_at.lt.${staleBefore})`,
    )
    .select("id");
  if (error) console.error("[document-summary] claim failed", { documentId, error: error.message });
  return data && data.length > 0 ? startedAt : null;
}
