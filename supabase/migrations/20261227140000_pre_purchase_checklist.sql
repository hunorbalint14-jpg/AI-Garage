-- Pre-purchase inspections, part 2: the checklist and what the buyer's report
-- needs. Columns only on existing tables, so their RLS (select-only for API
-- roles) already covers everything here.

alter table public.inspection_templates
  add column if not exists pre_purchase boolean not null default false;

-- Can't be done at a seller's address without a ramp.
alter table public.inspection_template_items
  add column if not exists needs_lift boolean not null default false;

alter table public.inspections
  -- Chosen by the mechanic, never by AI.
  add column if not exists verdict text
    check (verdict in ('no_major_problems', 'negotiate', 'serious_problems')),
  -- MOT history and recall status as they were on the day (VehicleFacts in
  -- src/lib/pre-purchase.ts), so the report doesn't change after it is sent.
  add column if not exists vehicle_facts jsonb,
  add column if not exists completed_at timestamptz;

alter table public.inspection_items
  add column if not exists not_checked_reason text,
  -- The mechanic's rough cost to put it right, including VAT.
  add column if not exists repair_estimate numeric(10,2) check (repair_estimate >= 0);

-- startInspection used to take the org's oldest active checklist. Now there is
-- one per kind, picked by pre_purchase.
create or replace function public.seed_pre_purchase_template(p_organization_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_template_id uuid;
begin
  select id into v_template_id
  from public.inspection_templates
  where organization_id = p_organization_id and pre_purchase
  limit 1;
  if v_template_id is not null then
    return v_template_id;
  end if;

  insert into public.inspection_templates (organization_id, name, pre_purchase)
  values (p_organization_id, 'Pre-purchase inspection', true)
  returning id into v_template_id;

  -- Labels are printed on the buyer's report, so no NSF/OSF shorthand. The
  -- 'Engine' and 'Electric & hybrid' sections are left out when the car's fuel
  -- type rules them out (startInspection).
  insert into public.inspection_template_items (template_id, section, label, needs_lift, sort_order)
  select v_template_id, s, l, lift, ord
  from (values
    ('Identity & paperwork',  'Chassis number (VIN) matches on the car and the V5C',  false,   10),
    ('Identity & paperwork',  'V5C logbook seen and details match the car',           false,   20),
    ('Identity & paperwork',  'Service history',                                      false,   30),
    ('Identity & paperwork',  'Keys (how many, and all working)',                     false,   40),
    ('Bodywork & glass',      'Paint match and signs of respraying',                  false,   50),
    ('Bodywork & glass',      'Panel gaps and signs of accident repair',              false,   60),
    ('Bodywork & glass',      'Rust on body panels',                                  false,   70),
    ('Bodywork & glass',      'Dents and scratches',                                  false,   80),
    ('Bodywork & glass',      'Doors, bonnet and boot open, shut and lock',           false,   90),
    ('Bodywork & glass',      'Windscreen and windows',                               false,  100),
    ('Wheels & tyres',        'Front left tyre condition and tread',                  false,  110),
    ('Wheels & tyres',        'Front right tyre condition and tread',                 false,  120),
    ('Wheels & tyres',        'Rear left tyre condition and tread',                   false,  130),
    ('Wheels & tyres',        'Rear right tyre condition and tread',                  false,  140),
    ('Wheels & tyres',        'Wheels, and locking wheel nut key',                    false,  150),
    ('Wheels & tyres',        'Spare wheel or repair kit',                            false,  160),
    ('Brakes',                'Front pads and discs',                                 true,  170),
    ('Brakes',                'Rear pads or shoes, and discs or drums',               true,  180),
    ('Brakes',                'Brake pipes and hoses',                                true,  190),
    ('Brakes',                'Handbrake',                                            false,  200),
    ('Brakes',                'Brake fluid level and condition',                      false,  210),
    ('Steering & suspension', 'Steering rack, joints and gaiters',                    true,  220),
    ('Steering & suspension', 'Front suspension arms and bushes',                     true,  230),
    ('Steering & suspension', 'Rear suspension and springs',                          true,  240),
    ('Steering & suspension', 'Shock absorbers',                                      true,  250),
    ('Steering & suspension', 'Wheel bearings',                                       true,  260),
    ('Underside',             'Corrosion on the chassis, sills and floor',            true,  270),
    ('Underside',             'Signs of welding or accident repair underneath',       true,  280),
    ('Underside',             'Driveshafts and CV boots',                             true,  290),
    ('Underside',             'Oil and fluid leaks seen from below',                  true,  300),
    ('Engine',                'Cold start',                                           false,  310),
    ('Engine',                'Engine noise',                                         false,  320),
    ('Engine',                'Exhaust smoke',                                        false,  330),
    ('Engine',                'Oil level and condition',                              false,  340),
    ('Engine',                'Oil and fuel leaks',                                   false,  350),
    ('Engine',                'Drive belts, and timing belt if visible or due',       false,  360),
    ('Engine',                'Exhaust system',                                       true,  370),
    ('Electric & hybrid',     'High-voltage battery health reading',                  false,  380),
    ('Electric & hybrid',     'Charging works, and cables included',                  false,  390),
    ('Electric & hybrid',     'High-voltage cables and covers',                       true,  400),
    ('Cooling & electrics',   'Coolant level and leaks',                              false,  410),
    ('Cooling & electrics',   'Fault-code scan',                                      false,  420),
    ('Cooling & electrics',   'Dashboard warning lights come on and go out',          false,  430),
    ('Cooling & electrics',   '12-volt battery and charging',                         false,  440),
    ('Cooling & electrics',   'Exterior lights',                                      false,  450),
    ('Cooling & electrics',   'Windows, mirrors and central locking',                 false,  460),
    ('Cooling & electrics',   'Wipers, washers and horn',                             false,  470),
    ('Interior',              'Heater and air conditioning',                          false,  480),
    ('Interior',              'Seatbelts and airbags',                                false,  490),
    ('Interior',              'Wear on seats, wheel and pedals fits the mileage',     false,  500),
    ('Interior',              'Damp or water leaks',                                  false,  510),
    ('Road test',             'Pulls away and accelerates normally',                  false,  520),
    ('Road test',             'Clutch',                                               false,  530),
    ('Road test',             'Gearbox and gear changes',                             false,  540),
    ('Road test',             'Brakes on the road',                                   false,  550),
    ('Road test',             'Steering: pulling or vibration',                       false,  560),
    ('Road test',             'Knocks and other noises',                              false,  570)
  ) as t(s, l, lift, ord);

  return v_template_id;
end;
$$;

revoke execute on function public.seed_pre_purchase_template(uuid) from public, anon, authenticated;
grant execute on function public.seed_pre_purchase_template(uuid) to service_role;

-- Every existing garage. New ones get it at signup.
select public.seed_pre_purchase_template(id) from public.organizations;
