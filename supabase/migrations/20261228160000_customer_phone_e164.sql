-- One format for matching phone numbers (#791). Twilio sends +447700900123;
-- staff type 07700 900123. Keep in step with e164() in src/lib/phone.ts.
alter table public.customers
  add column if not exists phone_e164 text generated always as (
    '+' || nullif(
      regexp_replace(
        regexp_replace(
          regexp_replace(phone, '\D', '', 'g'),
          '^00', ''),
        '^(440|0|(?=7\d{9}$))', '44'),
      '')
  ) stored;

-- Not unique: a family can share a number.
create index if not exists customers_org_phone_e164_idx
  on public.customers (organization_id, phone_e164) where phone_e164 is not null;
