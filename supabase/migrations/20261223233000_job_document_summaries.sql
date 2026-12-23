-- AI summaries of job PDFs (flag: job_document_summaries).
--
-- They live on the document's own row, so deleting the document, its job or
-- its customer removes the summary with it. Read access is the table's
-- existing branch-staff policy; writes stay service-role only.

alter table public.job_documents
  add column if not exists summary            jsonb,
  add column if not exists summary_status     text check (summary_status in ('pending', 'ready', 'failed')),
  add column if not exists summary_error      text,
  add column if not exists summary_model      text,
  add column if not exists summary_started_at timestamptz;

comment on column public.job_documents.summary_status is
  'null = never asked for. pending rows older than five minutes are treated as failed.';
