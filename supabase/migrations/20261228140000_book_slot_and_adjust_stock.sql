-- Two people could take the last bay, and two stock changes could lose one,
-- because the app read a number and then wrote. Here the database does both
-- in one step. book_slot and move_booking lock the branch, so online bookings
-- for it queue up. Staff may still book more in than there are bays.

-- How many bays (or, for visits, mechanics) are busy at some point between
-- p_from and p_to. Same count as occupiedBayCount in src/lib/slots.ts, which
-- greys out full times on the booking page: change them together.
create or replace function private.busy_count(
  p_location_id uuid, p_from timestamptz, p_to timestamptz, p_visit boolean, p_exclude uuid
) returns integer
language sql stable
set search_path = ''
as $$
  with held as (
    select b.bay_id,
           b.scheduled_at - t.travel as s,
           b.scheduled_at + make_interval(mins => b.duration_minutes) + t.travel as e
      from public.bookings b
     cross join lateral (select make_interval(mins => case when p_visit then coalesce(b.visit_travel_minutes, 0) else 0 end) as travel) t
     where b.location_id = p_location_id
       and (b.visit_postcode is not null) = p_visit
       and b.id is distinct from p_exclude
       -- An unpaid booking holds its slot for 30 minutes.
       and (b.status in ('scheduled', 'in_progress')
            or (b.status = 'payment_pending' and b.created_at > now() - interval '30 minutes'))
  ), busy as (
    select * from held where s < p_to and p_from < e
  )
  select (select count(distinct bay_id) from busy)::integer
       + coalesce((
           select max((select count(*) from busy y
                        where y.bay_id is null and y.s <= greatest(x.s, p_from) and greatest(x.s, p_from) < y.e))
             from busy x where x.bay_id is null
         ), 0)::integer;
$$;

create or replace function private.slot_free(
  p_location_id uuid, p_at timestamptz, p_minutes integer, p_visit boolean, p_travel integer, p_at_once integer, p_exclude uuid
) returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_drive interval := make_interval(mins => case when p_visit then coalesce(p_travel, 0) else 0 end);
  v_room integer := p_at_once;
begin
  -- Held until the booking is saved, so the next one counts it.
  perform pg_advisory_xact_lock(hashtextextended('book_slot:' || p_location_id, 0));
  if not p_visit then
    select count(*) into v_room from public.bays where location_id = p_location_id;
    if v_room = 0 then return true; end if; -- this branch doesn't use bays
  end if;
  return private.busy_count(
    p_location_id, p_at - v_drive, p_at + make_interval(mins => p_minutes) + v_drive, p_visit, p_exclude
  ) < v_room;
end;
$$;

-- Save a booking if there's room. Its id, or null when the slot is full.
create or replace function public.book_slot(p_booking jsonb, p_at_once integer default 1)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings := jsonb_populate_record(null::public.bookings, p_booking);
  v_columns text;
  v_id uuid;
begin
  if not private.slot_free(b.location_id, b.scheduled_at, coalesce(b.duration_minutes, 60),
                           b.visit_postcode is not null, b.visit_travel_minutes, p_at_once, null) then
    return null;
  end if;
  -- Only the columns given, so the others keep their defaults.
  select string_agg(quote_ident(k), ', ') into v_columns from jsonb_object_keys(p_booking) k;
  execute format('insert into public.bookings (%1$s) select %1$s from jsonb_populate_record(null::public.bookings, $1) returning id', v_columns)
    using p_booking into v_id;
  return v_id;
end;
$$;

-- A customer moves their own booking: 'moved', 'full', or 'closed' when it is
-- no longer waiting to happen. The new day has to be confirmed again.
create or replace function public.move_booking(p_booking_id uuid, p_at timestamptz, p_at_once integer default 1)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where id = p_booking_id;
  if b.id is null then return 'closed'; end if;
  if not private.slot_free(b.location_id, p_at, b.duration_minutes, b.visit_postcode is not null,
                           b.visit_travel_minutes, p_at_once, b.id) then
    return 'full';
  end if;
  update public.bookings
     set scheduled_at = p_at, confirmed_at = null, confirmation_sent_at = null, reschedule_requested_at = null
   where id = b.id and status = 'scheduled';
  return case when found then 'moved' else 'closed' end;
end;
$$;

-- Add to or take from a product's stock, never below zero. No row when the
-- product isn't at that branch.
create or replace function public.adjust_stock(p_product_id uuid, p_location_id uuid, p_delta integer)
returns table (previous_qty integer, new_qty integer)
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The lock makes a second change wait and then read the first one's result.
  select p.stock_qty into previous_qty from public.products p
   where p.id = p_product_id and p.location_id = p_location_id
     for update;
  if not found then return; end if;
  new_qty := greatest(0, previous_qty + p_delta);
  update public.products p set stock_qty = new_qty where p.id = p_product_id;
  return next;
end;
$$;

-- Server only: they write, and trust their caller's checks.
revoke execute on function private.busy_count(uuid, timestamptz, timestamptz, boolean, uuid) from public, anon, authenticated;
revoke execute on function private.slot_free(uuid, timestamptz, integer, boolean, integer, integer, uuid) from public, anon, authenticated;
revoke execute on function public.book_slot(jsonb, integer) from public, anon, authenticated;
revoke execute on function public.move_booking(uuid, timestamptz, integer) from public, anon, authenticated;
revoke execute on function public.adjust_stock(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.book_slot(jsonb, integer) to service_role;
grant execute on function public.move_booking(uuid, timestamptz, integer) to service_role;
grant execute on function public.adjust_stock(uuid, uuid, integer) to service_role;
