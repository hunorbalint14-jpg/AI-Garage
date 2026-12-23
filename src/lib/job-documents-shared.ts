// Limits and types shared by the browser card and the server.
export const JOB_DOCUMENT_MIME = "application/pdf";
export const JOB_DOCUMENT_MAX_BYTES = 20 * 1024 * 1024; // matches the bucket's file_size_limit
export const JOB_DOCUMENT_MAX_COUNT = 20; // per job

type Paged = { page: number | null };

export type DocumentSummary = {
  documentType: string;
  registration: string | null;
  summary: string;
  keyPoints: ({ text: string } & Paged)[];
  recommendedWork: ({ text: string } & Paged)[];
  amounts: ({ label: string; amount: string } & Paged)[];
  dates: ({ label: string; date: string } & Paged)[];
};

export type SummaryError = "too_long" | "unreadable" | "declined" | "unavailable";

export const SUMMARY_ERROR_TEXT: Record<SummaryError, string> = {
  too_long: "This PDF is too long to summarise.",
  unreadable: "This PDF couldn't be read. It may be password-protected or damaged.",
  declined: "The AI declined to summarise this PDF.",
  unavailable: "The summary didn't finish.",
};

// Trying again can't help with a file that is too long or locked.
export const canRetrySummary = (error: SummaryError) => error === "unavailable" || error === "declined";

export type SummaryState =
  | { status: "none" }
  | { status: "pending" }
  | { status: "failed"; error: SummaryError }
  | { status: "ready"; summary: DocumentSummary };

export type JobDocument = {
  id: string;
  filename: string;
  size_bytes: number;
  created_at: string;
  summaryState: SummaryState;
};
