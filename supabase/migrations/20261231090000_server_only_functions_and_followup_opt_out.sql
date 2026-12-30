-- Only the server calls these two functions.
revoke execute on function public.rollup_page_views(date) from public, anon, authenticated;
revoke execute on function public.quotes_increment_view(uuid) from public, anon, authenticated;
grant execute on function public.rollup_page_views(date) to service_role;
grant execute on function public.quotes_increment_view(uuid) to service_role;

-- Follow-ups about deferred work now carry the opt-out link campaigns have.
alter table public.unsubscribe_tokens drop constraint if exists unsubscribe_tokens_source_check;
alter table public.unsubscribe_tokens
  add constraint unsubscribe_tokens_source_check check (source in ('tyre_care', 'campaign', 'win_back', 'deferred_followup'));
