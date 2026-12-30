-- Where a branch's customers reach it when they reply to an email. Null = nobody
-- reads replies, and the email says so. Column on an existing table: locations'
-- RLS policies (members only, select only) already cover it.
alter table public.locations
  add column if not exists reply_email text;
