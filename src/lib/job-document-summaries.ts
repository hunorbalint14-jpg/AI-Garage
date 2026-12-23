import type { createAdminClient } from "@/lib/supabase/admin";
import { summariseDocument } from "@/lib/ai-document-summary";
import { JOB_DOCUMENT_BUCKET } from "@/lib/job-documents";

type Admin = ReturnType<typeof createAdminClient>;

// Runs after the response has been sent. Only the run that holds the claim may
// write its result; if the document was deleted meanwhile, nothing is written.
export async function runSummary(
  admin: Admin,
  doc: { id: string; storagePath: string; startedAt: string },
  usage: { locationId: string; organizationId: string; userId: string },
): Promise<void> {
  const { data: file, error } = await admin.storage.from(JOB_DOCUMENT_BUCKET).download(doc.storagePath);
  if (error) console.error("[document-summary] download failed", { documentId: doc.id, error: error.message });

  const result = file
    ? await summariseDocument(new Uint8Array(await file.arrayBuffer()), usage)
    : ({ ok: false, error: "unavailable" } as const);

  const { error: saveError } = await admin
    .from("job_documents")
    .update(
      result.ok
        ? { summary_status: "ready", summary: result.summary, summary_model: result.model, summary_error: null }
        : { summary_status: "failed", summary_error: result.error },
    )
    .eq("id", doc.id)
    .eq("summary_started_at", doc.startedAt);
  if (saveError) console.error("[document-summary] save failed", { documentId: doc.id, error: saveError.message });
}
