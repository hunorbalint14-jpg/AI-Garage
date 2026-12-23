"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { claimSummary, runSummary } from "@/lib/job-document-summaries";
import { logAudit } from "@/lib/audit";
import {
  JOB_DOCUMENT_BUCKET,
  cleanFilename,
  jobDocumentPath,
  looksLikePdf,
  removeJobDocuments,
} from "@/lib/job-documents";
import { JOB_DOCUMENT_MAX_BYTES, JOB_DOCUMENT_MAX_COUNT, JOB_DOCUMENT_MIME } from "@/lib/job-documents-shared";

// Every action re-checks that the job or document belongs to the caller's
// active branch: the browser only ever holds ids.

export type ActionResult = { error: string } | { success: true };

type Admin = ReturnType<typeof createAdminClient>;

async function guard(): Promise<
  { error: string } | { ctx: Awaited<ReturnType<typeof requireStaffContext>>; admin: Admin }
> {
  if (!(await isFeatureEnabled("job_documents"))) return { error: "Job documents are not enabled." };
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  return { ctx, admin: createAdminClient() };
}

type DocumentRow = { id: string; job_id: string; location_id: string; storage_path: string; status: string };

async function ownDocument(admin: Admin, locationId: string, documentId: string): Promise<DocumentRow | null> {
  const { data } = await admin
    .from("job_documents")
    .select("id, job_id, location_id, storage_path, status")
    .eq("id", documentId)
    .maybeSingle();
  const row = data as DocumentRow | null;
  return row && row.location_id === locationId ? row : null;
}

// Starts a summary that carries on after the response is sent. The card shows
// progress from the row, so staff can leave the page meanwhile.
async function startSummary(
  ctx: Awaited<ReturnType<typeof requireStaffContext>>,
  admin: Admin,
  doc: DocumentRow,
): Promise<ActionResult> {
  const limited = await enforceRateLimit("ai", ctx.user.id);
  if (!limited.ok) return tooManyAttemptsError(limited.retryAfter);
  const startedAt = await claimSummary(admin, doc.id);
  if (!startedAt) return { error: "This PDF is already being summarised." };
  after(() =>
    runSummary(
      admin,
      { id: doc.id, storagePath: doc.storage_path, startedAt },
      { locationId: ctx.location.id, organizationId: ctx.organization.id, userId: ctx.user.id },
    ),
  );
  return { success: true };
}

export async function prepareJobDocument(
  jobId: string,
  args: { filename: string; mime: string; sizeBytes: number },
): Promise<{ error: string } | { success: true; documentId: string; url: string }> {
  const g = await guard();
  if ("error" in g) return g;
  const { ctx, admin } = g;

  if (args.mime !== JOB_DOCUMENT_MIME) return { error: "Only PDF files can be added." };
  if (!Number.isFinite(args.sizeBytes) || args.sizeBytes <= 0) return { error: "That file is empty." };
  if (args.sizeBytes > JOB_DOCUMENT_MAX_BYTES) return { error: "That PDF is too large (20 MB max)." };

  const { data: job } = await admin.from("jobs").select("id, location_id").eq("id", jobId).maybeSingle();
  if (!job || job.location_id !== ctx.location.id) return { error: "Job not found." };

  const cleaned = await removeJobDocuments(admin, { abandonedOnJob: jobId });
  if ("error" in cleaned) console.error("[job-documents] cleanup failed", { jobId, error: cleaned.error });

  const { count, error: countError } = await admin
    .from("job_documents")
    .select("id", { count: "exact", head: true })
    .eq("job_id", jobId);
  if (countError) return { error: "Could not start the upload. Try again." };
  if ((count ?? 0) >= JOB_DOCUMENT_MAX_COUNT) {
    return { error: `Up to ${JOB_DOCUMENT_MAX_COUNT} documents per job.` };
  }

  const documentId = randomUUID();
  const path = jobDocumentPath(ctx.location.id, jobId, documentId);
  const { error: insertError } = await admin.from("job_documents").insert({
    id: documentId,
    job_id: jobId,
    location_id: ctx.location.id,
    storage_path: path,
    filename: cleanFilename(args.filename),
    size_bytes: args.sizeBytes,
    uploaded_by: ctx.user.id,
  });
  if (insertError) return { error: "Could not start the upload. Try again." };

  const { data, error } = await admin.storage.from(JOB_DOCUMENT_BUCKET).createSignedUploadUrl(path);
  if (error || !data) {
    await admin.from("job_documents").delete().eq("id", documentId);
    return { error: "Could not start the upload. Try again." };
  }
  return { success: true, documentId, url: data.signedUrl };
}

// Called once the browser has uploaded. Nothing is listed until the stored
// file itself has been checked.
export async function confirmJobDocument(documentId: string): Promise<ActionResult> {
  const g = await guard();
  if ("error" in g) return g;
  const { ctx, admin } = g;

  const doc = await ownDocument(admin, ctx.location.id, documentId);
  if (!doc) return { error: "Document not found." };
  if (doc.status === "ready") return { success: true };

  const { data: file, error } = await admin.storage.from(JOB_DOCUMENT_BUCKET).download(doc.storage_path);
  if (error || !file) return { error: "Upload not found. Try again." };

  if (!looksLikePdf(new Uint8Array(await file.slice(0, 1024).arrayBuffer()))) {
    const rejected = await removeJobDocuments(admin, { documentId });
    if ("error" in rejected) console.error("[job-documents] reject cleanup failed", { documentId, error: rejected.error });
    return { error: "That file isn't a PDF." };
  }

  const { error: updateError } = await admin
    .from("job_documents")
    .update({ status: "ready", size_bytes: file.size })
    .eq("id", documentId);
  if (updateError) return { error: "Could not save the document. Try again." };

  // No filename here: audit entries outlive a customer's erasure, and names
  // like "J Smith warranty.pdf" are personal data.
  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "job_document.upload",
    entityType: "job",
    entityId: doc.job_id,
    metadata: { document_id: documentId, size_bytes: file.size },
  });

  // The PDF is saved either way: if this can't start, the card offers a
  // Summarise button instead.
  if (await isFeatureEnabled("job_document_summaries")) {
    const started = await startSummary(ctx, admin, doc);
    if ("error" in started) console.warn("[job-documents] summary not started", { documentId, error: started.error });
  }

  revalidatePath(`/staff/jobs/${doc.job_id}`);
  return { success: true };
}

export async function summariseJobDocument(documentId: string): Promise<ActionResult> {
  const g = await guard();
  if ("error" in g) return g;
  const { ctx, admin } = g;
  if (!(await isFeatureEnabled("job_document_summaries"))) return { error: "Document summaries are not enabled." };

  const doc = await ownDocument(admin, ctx.location.id, documentId);
  if (!doc || doc.status !== "ready") return { error: "Document not found." };

  const started = await startSummary(ctx, admin, doc);
  if ("error" in started) return started;

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "job_document.summarise",
    entityType: "job",
    entityId: doc.job_id,
    metadata: { document_id: documentId },
  });

  revalidatePath(`/staff/jobs/${doc.job_id}`);
  return { success: true };
}

export async function deleteJobDocument(documentId: string): Promise<ActionResult> {
  const g = await guard();
  if ("error" in g) return g;
  const { ctx, admin } = g;

  const doc = await ownDocument(admin, ctx.location.id, documentId);
  if (!doc) return { error: "Document not found." };

  const result = await removeJobDocuments(admin, { documentId });
  if ("error" in result) return { error: "Could not delete the document. Try again." };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "job_document.delete",
    entityType: "job",
    entityId: doc.job_id,
    metadata: { document_id: documentId },
  });

  revalidatePath(`/staff/jobs/${doc.job_id}`);
  return { success: true };
}
