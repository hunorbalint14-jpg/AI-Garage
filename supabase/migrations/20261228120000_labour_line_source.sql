-- Where a labour line's hours came from (#500), so quoted hours can later be
-- compared with clocked time per source. Null = typed in by hand.
alter table public.job_items
  add column if not exists labour_source text check (labour_source in ('garage', 'ai'));
alter table public.quote_items
  add column if not exists labour_source text check (labour_source in ('garage', 'ai'));
