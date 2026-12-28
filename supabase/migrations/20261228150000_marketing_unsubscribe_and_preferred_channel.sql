-- Campaigns and win-back messages now carry the opt-out link tyre care has (#792).
alter table public.unsubscribe_tokens drop constraint if exists unsubscribe_tokens_source_check;
alter table public.unsubscribe_tokens
  add constraint unsubscribe_tokens_source_check check (source in ('tyre_care', 'campaign', 'win_back'));

-- How a customer wants reminders (#808). Null: every channel the branch has on.
alter table public.customers
  add column if not exists preferred_channel text check (preferred_channel in ('email', 'sms', 'whatsapp'));
