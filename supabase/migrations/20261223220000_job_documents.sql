-- PDFs attached to a job card (inspection reports from other garages, warranty
-- and insurer authorisations, previous invoices).
--
-- A row is created before the browser uploads, as 'uploading', so an abandoned
-- upload can still be found and removed. It becomes 'ready' once the server
-- has checked that the stored file really is a PDF.
--
-- The customer isn't stored here: it is always the job's customer, so erasing
-- a customer finds their documents through public.jobs.

create table if not exists public.job_documents (
  id               uuid primary key default gen_random_uuid(),
  job_id           uuid not null references public.jobs(id) on delete cascade,
  location_id      uuid not null references public.locations(id) on delete cascade,
  organization_id  uuid references public.organizations(id) on delete cascade,
  storage_path     text not null unique,
  filename         text not null,
  size_bytes       bigint not null,
  status           text not null default 'uploading' check (status in ('uploading', 'ready')),
  uploaded_by      uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now()
);

create index if not exists job_documents_job_idx
  on public.job_documents (job_id, created_at desc);

create trigger set_org_from_location
  before insert on public.job_documents
  for each row execute function private.set_org_from_location();

alter table public.job_documents enable row level security;

-- Read-only to branch staff. Every write goes through a server action on the
-- service-role client, so there is deliberately no write policy.
create policy "job_documents_member_read" on public.job_documents
  for select to authenticated
  using (private.is_location_member(location_id));

grant select on public.job_documents to authenticated;
grant all on public.job_documents to service_role;

-- Private bucket with NO storage policies (absence denies anon/authenticated):
-- uploads use service-role signed URLs, reads use short-lived signed URLs.
-- Storage itself refuses anything over 20 MB or not sent as a PDF.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('job-documents', 'job-documents', false, 20971520, array['application/pdf'])
on conflict (id) do nothing;
