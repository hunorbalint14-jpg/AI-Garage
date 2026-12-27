-- Pre-purchase inspections, part 4: going to the seller. Columns only on
-- existing tables, so their RLS (select-only for API roles) already covers them.

-- VisitSettings in src/lib/visits.ts. Null = inspections at the garage only.
alter table public.locations
  add column if not exists inspection_visits jsonb;

alter table public.bookings
  -- Set means a mechanic goes to the car, so the booking takes no bay. Kept
  -- when the rest is deleted, so the invoice still says where the visit was.
  add column if not exists visit_postcode text,
  -- About the seller, who isn't a customer: deleted 30 days after the visit.
  add column if not exists visit_address text,
  add column if not exists seller_name text,
  add column if not exists seller_phone text,
  -- What the buyer pays, including any VAT. Null on a visit = the garage still
  -- has to confirm it.
  add column if not exists visit_fee numeric(10,2) check (visit_fee >= 0),
  -- Each way, as the branch had it set when this was booked.
  add column if not exists visit_travel_minutes integer check (visit_travel_minutes >= 0);

-- For the daily deletion of sellers' details.
create index if not exists bookings_seller_details_idx
  on public.bookings (scheduled_at)
  where visit_address is not null;
