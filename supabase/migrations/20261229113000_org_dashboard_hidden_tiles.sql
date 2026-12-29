-- Tiles the garage has taken off its staff dashboard (keys in DASHBOARD_TILES,
-- src/lib/dashboard.ts). Hidden rather than shown ones are stored, so a tile
-- added later appears for everyone. Column on an existing table:
-- organizations' RLS policies already cover it.
alter table public.organizations
  add column if not exists dashboard_hidden_tiles text[] not null default '{}';
