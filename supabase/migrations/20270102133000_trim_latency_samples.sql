-- latency_samples was never cleaned up, and was most of the database's size.
-- Keep the last 7 days; runUptimeMaintenance deletes older rows every hour from
-- now on. Emptying the table and putting the recent rows back frees the disk
-- space at once; a plain delete would only mark it for reuse.
do $$
begin
  lock table public.latency_samples in access exclusive mode;

  create temp table latency_keep on commit drop as
    select * from public.latency_samples where checked_at >= now() - interval '7 days';

  truncate public.latency_samples;

  insert into public.latency_samples overriding system value select * from latency_keep;
end $$;
