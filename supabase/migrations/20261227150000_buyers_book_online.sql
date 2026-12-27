-- Pre-purchase inspections, part 3: buyers book online and can tell us they
-- bought the car. Columns only on existing tables, so their RLS (select-only
-- for API roles) already covers everything here.

alter table public.bookings
  -- When the buyer confirmed the seller agreed, and asked for the inspection
  -- to go ahead inside the 14-day cancellation period (BUYER_TERMS in
  -- src/lib/pre-purchase.ts). Null when staff made the booking.
  add column if not exists buyer_agreed_at timestamptz;

alter table public.inspections
  add column if not exists bought_at timestamptz,
  add column if not exists repair_quote_wanted boolean not null default false;
