-- The title is optional on every quote form, and was in the tables this one
-- replaced, but saving a quote without one failed.
alter table public.quotes alter column title drop not null;
