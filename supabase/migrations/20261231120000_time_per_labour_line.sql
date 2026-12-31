-- Which labour line the time was clocked on, so a job with several lines can
-- count towards the garage's own labour time (#500). Null = something else on
-- the job, or time clocked before this existed.
alter table public.job_time_entries
  add column if not exists job_item_id uuid references public.job_items(id) on delete set null;

create index if not exists job_time_entries_item_idx on public.job_time_entries (job_item_id);
