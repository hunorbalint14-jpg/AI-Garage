# User manual generator

Generates the end-to-end user manual (`/docs/userguide?t=…`, served through the
doc-shares gate) from a single section manifest + auto-captured screenshots.

## Pieces

| File | Role |
|---|---|
| `docs/help/manual.content.ts` | **Source of truth.** One entry per section (both portals): title, purpose, numbered steps, route, persona. Drives capture *and* the HTML. Sections with `noShot: true` are **concept pages** (Part 0, "How it works") — full-width `prose`, no screenshot, skipped by the capturer. |
| `scripts/seed-demo.ts` | Builds a deterministic, populated demo tenant on `smith-motors`. **Local Supabase only** (hard-guarded). |
| `scripts/demo-constants.ts` | Shared demo logins/tenant, imported by the seed *and* the capture login. |
| `playwright.screenshots.config.ts` + `e2e/screenshots/*` | Logs in (staff + customer) and screenshots every section → `docs/internal/help-images/`. Separate from the smoke suite; never runs in CI. |
| `scripts/build-help-doc.ts` | Inlines the pictures (as WebP) + WebM clips (data URIs) and writes TWO self-contained files: `docs/internal/user-guide.html` (full) and `docs/internal/user-guide-customer.html` (concepts + customer guide only). Also renders role badges, troubleshooting blocks, per-part FAQs, animated concept diagrams, interactive steppers and the in-page search. |
| `e2e/screenshots/video.spec.ts` | Records short WebM walkthroughs for sections with `video` into `docs/internal/help-videos/` (runs after the stills so flows can't spoil a screenshot). |

## Run it (locally)

The seed creates auth users with the service-role key, so it **refuses any
non-local Supabase**. Point the app at a local instance first:

```bash
supabase start                 # local Postgres + Auth (config.toml is committed)
supabase db reset              # apply migrations + supabase/seed.sql (the two base orgs)

# ⚠️ Restore the API-role grants (see "Gotchas" below) — a fresh local reset
# doesn't grant anon/authenticated/service_role on public tables like the cloud
# baseline does, so the seed (and the app) get "permission denied" without this:
docker exec -i "$(docker ps --format '{{.Names}}' | grep supabase_db)" \
  psql -U postgres -d postgres <<'SQL'
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant all on all functions in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
SQL

# point .env.local at the local stack (back up your cloud one first):
#   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
#   NEXT_PUBLIC_SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY = values `supabase start` printed
#   NEXT_PUBLIC_ROOT_DOMAIN=localtest.me:3000   (leave as-is)
# stop any running `npm run dev` first (capture boots its own, reuseExistingServer).

npm run help:gen               # seed → capture → build
# or individually:
npm run help:seed
npm run help:capture           # boots `npm run dev`, drives the seeded tenant
npm run help:build
# afterwards: restore your cloud .env.local
```

## Gotchas

- **Grants.** As above — `supabase db reset` on a fresh local stack leaves the
  API roles without `SELECT/INSERT/...` on the app's tables (cloud projects get
  these from the platform baseline, not a migration). Run the grant block once
  per reset or the seed fails at the first query with `permission denied`.
- **The seed is local-only.** It uses the service-role key + creates auth users,
  so it refuses any non-local `NEXT_PUBLIC_SUPABASE_URL`.
- **MOT history fixtures.** The seeded demo vehicles have no real DVSA record, so
  the MOT-history page would be empty. `lookupMotHistory` (`src/lib/dvla.ts`)
  returns canned records for the demo registrations when `DEMO_MOT_FIXTURES=1`.
  The capture config sets this env on the dev server it boots (and forces
  `reuseExistingServer: false` so a plain `npm run dev` can't shadow it); prod
  never sets it. Add a vehicle to the seed → add its reg to `DEMO_MOT_FIXTURES`.

Demo logins (also printed by the seed): `owner@smith-motors.demo` /
`demo.customer@smith-motors.demo`, password `DemoPassw0rd!`.

Capture hits the tenant at `http://smith-motors.localtest.me:3000`, so keep
`NEXT_PUBLIC_ROOT_DOMAIN=localtest.me:3000` in `.env.local`.

## Output

- `docs/internal/user-guide.html` (full) and `docs/internal/user-guide-customer.html`
  (customer-only) — the committed artifacts (self-contained; served via the gate
  and, for the full build, at the authenticated `/staff/manual`). A picture or video that isn't
  on disk is taken from the manual built before, so after a change to the words
  `npm run help:build` is enough. A test (`src/app/staff/manual/manual.test.ts`)
  fails when a section in the source is missing from the built files.
- `docs/internal/help-images/**`, `docs/internal/help-videos/**` and
  `e2e/screenshots/.auth/**` are intermediate and gitignored.

## Share it

Platform admins only: `/admin/doc-shares` on the admin host (`admin.<root>`) →
mint **"User manual"** → copy the one-time link. Revoke any time.

## Add a section

Append one entry to `docs/help/manual.content.ts` (id, title, purpose, steps,
route, persona) and re-run `npm run help:gen`. The screenshot filename is
`<portal>/<id>.png`; dynamic detail pages use `capture.clickToDetail` to drill in
from a listing route.

For a **concept page** (no UI to shoot), set `noShot: true` and use `prose` (array
of paragraphs) instead of `steps`. It's skipped by the capturer, so a plain
`npm run help:build` is enough — no seed/capture needed.
