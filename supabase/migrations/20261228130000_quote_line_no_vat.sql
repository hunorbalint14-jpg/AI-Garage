-- A quote line that carries no VAT, such as an MOT test fee (#786). The other
-- lines take the rate on quotes.vat_rate.
alter table public.quote_items
  add column if not exists no_vat boolean not null default false;
