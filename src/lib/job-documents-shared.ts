// Limits shared by the browser upload card and the server.
export const JOB_DOCUMENT_MIME = "application/pdf";
export const JOB_DOCUMENT_MAX_BYTES = 20 * 1024 * 1024; // matches the bucket's file_size_limit
export const JOB_DOCUMENT_MAX_COUNT = 20; // per job

export type JobDocument = {
  id: string;
  filename: string;
  size_bytes: number;
  created_at: string;
};
