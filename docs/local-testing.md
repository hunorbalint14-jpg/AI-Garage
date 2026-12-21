# Local testing

Everything here runs against a local Supabase stack with no third-party keys.
Integrations (Stripe, Twilio, Resend, accounting, DVSA) degrade to
"not configured" and are tested separately with sandbox keys — see
`docs/money-path-dryrun.md` for the Stripe run.

## One-time setup

- Node 22, Docker, and the Supabase CLI **2.x** (`npx supabase@2 …`). CLI 3
  refuses `supabase/config.toml` (`inbucket … is no longer supported`).

```bash
npx supabase@2 start          # applies every migration + supabase/seed.sql
npx supabase@2 status -o env  # URL, anon key, service-role key for .env.local
```

`.env.local` needs only the core set (`npm run check:env` lists it):

```
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=<ANON_KEY>
SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY>
NEXT_PUBLIC_ROOT_DOMAIN=localtest.me:3000
APP_ENCRYPTION_KEY=<openssl rand -base64 32>
CRON_SECRET=<random>
RESET_TOKEN_SECRET=<random>
PLATFORM_ADMIN_EMAILS=owner@smith-motors.demo
DEMO_MOT_FIXTURES=1            # canned MOT history for the demo plates
```

Then `npm run help:seed` (demo tenant `smith-motors`; staff
`owner@smith-motors.demo`, customer `demo.customer@smith-motors.demo`,
password `DemoPassw0rd!`) and `npm run dev`.

| URL | What |
|---|---|
| http://smith-motors.localtest.me:3000/staff/login | Staff portal |
| http://smith-motors.localtest.me:3000/login | Customer portal |
| http://admin.localtest.me:3000 | Platform admin |
| http://green-auto.localtest.me:3000 | Second tenant (isolation checks) |
| http://127.0.0.1:54324 | Mailpit (Supabase auth emails) |

## Suites

| Command | What it proves | Needs |
|---|---|---|
| `npm run test:run` | Unit tests | nothing |
| `npm run test:db` | RLS on real Postgres: no cross-tenant reads, API roles can't write, customers see only their own rows, the owner-MFA flag closes reads | stack + seed |
| `npm run test:e2e:authed` | Real logins; every staff and customer section renders; cross-subdomain isolation; every cron refuses a missing secret and runs with it | stack + seed (starts `next dev` itself, or reuses one) |
| `npm run test:e2e` | Public smoke pages | nothing |
| `npm run test:stripe` | Stripe still accepts what the app sends: Connect Stripe, every Checkout page, card payments with our fee, no-show charges, service plans, refunds | `STRIPE_TEST_SECRET_KEY` (test mode; live keys are refused) |

CI runs the first two rows plus the authed E2E in the `local-stack` job.
`test:stripe` runs daily, and on pushes that touch the Stripe code or packages,
in `stripe-contract.yml` (repo secret `STRIPE_TEST_SECRET_KEY`). Test mode can
have different platform settings from live, so a rule Stripe applies only to the
live account won't show there; those reach ops through the alert in
`src/lib/stripe-connect-alert.ts`. It runs the app's own code with a faked
database, so it doesn't cover the customer typing a card into Stripe's page. The
card payments run on the newest test garage that finished Stripe's onboarding;
if none has, press Connect Stripe with test keys and finish it once by hand.

## Gotchas

- **Passkeys** need a secure context, which `http://*.localtest.me` isn't, and
  the RP ID otherwise falls back to `localtest.me:3000` (port included, so
  invalid). Set `WEBAUTHN_RP_ID=localhost` and `PREVIEW_TENANT_SLUG=smith-motors`
  and use `http://localhost:3000`.
- **Return links** (Stripe Checkout/Connect, OAuth, email CTAs) point at
  `https://ai-garage.co.uk` when the root domain is a localtest one
  (`publicOrigin()`); copy the path back onto your local host.
- **Behind an HTTP proxy** (some sandboxes), Chromium sends `*.localtest.me`
  through it and the dev server's HMR websocket fails, so the page never
  hydrates and forms submit as plain GETs. Run Playwright with
  `PLAYWRIGHT_LAUNCH_ARGS=--no-proxy-server`; `PLAYWRIGHT_CHROMIUM_PATH` points
  at a preinstalled Chromium if the pinned build isn't downloaded. The server
  side needs `NODE_USE_ENV_PROXY=1 npm run dev` there too, or outbound calls
  (Resend, Anthropic, Stripe) fail with "Unable to fetch data".
- **Real email keys locally:** the seed's addresses (`*.demo`, `*.example`)
  don't exist, so sending to them bounces and hurts the sending domain. Before
  setting `RESEND_API_KEY`, point seeded customer/supplier emails at
  `delivered+…@resend.dev` and add the demo staff logins to
  `email_suppressions`.
- `mot-delta` and `mot-reconcile` return 502 without DVSA keys on purpose (so
  `/admin/health` alerts); the cron spec expects that locally.
