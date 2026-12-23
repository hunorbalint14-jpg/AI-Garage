"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Trash2 } from "lucide-react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { useConfirm } from "@/components/confirm-provider";
import { JOB_DOCUMENT_MAX_BYTES, JOB_DOCUMENT_MIME, type JobDocument } from "@/lib/job-documents-shared";
import { confirmJobDocument, deleteJobDocument, prepareJobDocument } from "./actions";

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/London",
  });
}

export function DocumentsCard({ jobId, documents }: { jobId: string; documents: JobDocument[] }) {
  const router = useRouter();
  const confirm = useConfirm();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"upload" | string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(file: File) {
    setError(null);
    if (file.type !== JOB_DOCUMENT_MIME) return setError("Only PDF files can be added.");
    if (file.size > JOB_DOCUMENT_MAX_BYTES) return setError("That PDF is too large (20 MB max).");

    setBusy("upload");
    try {
      const prep = await prepareJobDocument(jobId, { filename: file.name, mime: file.type, sizeBytes: file.size });
      if ("error" in prep) return setError(prep.error);
      const put = await fetch(prep.url, { method: "PUT", body: file, headers: { "content-type": JOB_DOCUMENT_MIME } });
      if (!put.ok) return setError("Upload failed. Check your connection and try again.");
      const saved = await confirmJobDocument(prep.documentId);
      if ("error" in saved) return setError(saved.error);
      router.refresh();
    } catch {
      setError("Upload failed. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete(doc: JobDocument) {
    const ok = await confirm({
      title: `Delete ${doc.filename}?`,
      description: "The PDF is removed from this job permanently.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    setBusy(doc.id);
    try {
      const result = await deleteJobDocument(doc.id);
      if ("error" in result) setError(result.error);
      else router.refresh();
    } catch {
      setError("Could not delete the document. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="rounded-lg border p-4 flex flex-col gap-3" aria-labelledby="job-documents-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id="job-documents-heading"
            className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ws-text-3"
          >
            Documents
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Reports, authorisations and old invoices for this job. PDF, up to 20 MB. Only staff can see them.
          </p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={JOB_DOCUMENT_MIME}
          className="hidden"
          aria-label="Choose a PDF"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ""; // so the same file can be picked again after an error
            if (file) void handleFile(file);
          }}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy !== null}
          className="inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted/40 disabled:opacity-50"
        >
          {busy === "upload" && <AigSpinner />}
          {busy === "upload" ? "Uploading" : "Add PDF"}
        </button>
      </div>

      {documents.length > 0 && (
        <ul className="divide-y">
          {documents.map((doc) => (
            <li key={doc.id} className="flex items-center gap-3 py-2">
              <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <a
                  href={`/staff/jobs/${jobId}/documents/${doc.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block truncate text-sm font-medium underline-offset-2 hover:underline"
                >
                  {doc.filename}
                </a>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {formatSize(doc.size_bytes)} · {formatDate(doc.created_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleDelete(doc)}
                disabled={busy !== null}
                aria-label={`Delete ${doc.filename}`}
                className="rounded p-2 text-muted-foreground hover:text-ws-red disabled:opacity-50"
              >
                {busy === doc.id ? <AigSpinner /> : <Trash2 className="h-4 w-4" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p role="alert" className="text-sm text-ws-red">
          {error}
        </p>
      )}
    </section>
  );
}
