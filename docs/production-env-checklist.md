# Production environment checklist

The single source of truth for what must be set before a real garage goes live.
Run the automated check, then work the runtime verifications at the bottom.

```bash
npm run check:env      # loads .env.local locally, or checks the ambient env in CI/deploy
```

It exits non-zero if any **CORE** var is missing and warns about missing
**FEATURE** vars (with the exact failure mode). The machine-readable spec lives
in [`src/lib/env-checklist.ts`](../src/lib/env-checklist.ts) and is unit-tested;
keep it in step with the code.

> Tip: to check the production env without shipping secrets anywhere, paste the
> prod env into a scratch shell and run `npx tsx scripts/check-env.ts`.

## CORE — the app does not function without these

| Var | Why |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` | Database, auth, and every server write / webhook / cron. |
| `NEXT_PUBLIC_ROOT_DOMAIN` | Subdomain → organisation resolution (multi-tenant routing). |
| `APP_ENCRYPTION_KEY` | Field-level encryption (Xero tokens). **32 bytes base64** — throws hard if missing/malformed. |
| `RESET_TOKEN_SECRET` | Signs password-reset tokens. |
| `CRON_SECRET` | Gates the cron endpoints — without it anyone can trigger reminders/dunning/etc. |

## FEATURE — the feature silently degrades if missing

Grouped; see `npm run check:env` output for the per-var failure mode.

- **Payments (Stripe)** — `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (missing → webhook 500s, payments never confirmed), `STRIPE_PLATFORM_WEBHOOK_SECRET` (missing → top-ups and plan changes only land when the owner opens Billing), `STRIPE_TENANT_PRICE_PRO_MONTHLY`, `STRIPE_TENANT_PRICE_GROWTH_ANNUAL`. Optional: `STRIPE_PLATFORM_FEE_PERCENT` (default 2).
- **AI (Anthropic)** — `ANTHROPIC_API_KEY` (read implicitly by the SDK; assist, drafting, receptionist).
- **Setup lookups** — `COMPANIES_HOUSE_API_KEY` (Companies House REST key: company search in the setup copilot), `HMRC_CLIENT_ID` + `HMRC_CLIENT_SECRET` (HMRC Developer Hub app subscribed to "Check a UK VAT number" v2.0). Optional `HMRC_API_BASE` (default production; `https://test-api.service.hmrc.gov.uk` for the sandbox). Missing → the copilot skips the lookup and the VAT card says it couldn't check.
- **Email (Resend)** — `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `RESEND_SENDER_NAME`, `RESEND_WEBHOOK_SECRET`.
- **Rate limiting (Upstash)** — one of the pairs `UPSTASH_REDIS_REST_URL`+`UPSTASH_REDIS_REST_TOKEN` **or** `UPSTASH_KV_REST_API_URL`+`UPSTASH_KV_REST_API_TOKEN`. Missing → **auth endpoints unthrottled**.
- **Vehicle data (DVLA/DVSA)** — `DVLA_VES_API_KEY`, `DVSA_CLIENT_ID`, `DVSA_CLIENT_SECRET`, `DVSA_API_KEY` (the legacy name `DVSA_MOT_API_KEY` is also accepted), `DVSA_TOKEN_URL`, `DVSA_SCOPE`. `DVLA_VES_API_KEY` is the DVLA Vehicle Enquiry Service (tax/fuel); the five `DVSA_*` vars are the MOT History API — MOT lookups, recalls and the nightly MOT sync + reconcile crons.
- **Maps (Google)** — `GOOGLE_MAPS_API_KEY`, restricted to the Routes API and Places API (New), both enabled in the same Google Cloud project. Routes measures the drive for garages that charge per mile to inspect a car at the seller's address; Places suggests addresses as people type, for garages that switch it on. Missing → those garages confirm each call-out fee by hand and addresses are typed in full; set fees still work.
- **SMS/WhatsApp (Twilio)** — `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `TWILIO_WHATSAPP_FROM`.
- **Xero** — `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`, `XERO_SALES_ACCOUNT_CODE`.
- **Passkeys** — `WEBAUTHN_RP_ID`, `WEBAUTHN_RP_NAME`.
- **Support** — `PLATFORM_SUPPORT_EMAIL` (missing → ticket devops email skipped), `PLATFORM_ADMIN_EMAILS`.
- **Ops alerting** — `SLACK_OPS_WEBHOOK_URL` (optional; alerts fall back to email). Alerts email `PLATFORM_SUPPORT_EMAIL` / `PLATFORM_ADMIN_EMAILS`, so with **neither** Slack nor an ops email set, a firing alert reaches nobody. Verify with `/admin/health` → **Send test alert** — see [ops-escalation.md](ops-escalation.md) (#450).
- **Supplier ordering** — none today: the launch (manual) connector reuses the Resend email path and `APP_ENCRYPTION_KEY`. A trade-API connector adds its credentials here — see [supplier-connectivity-spike.md](supplier-connectivity-spike.md) (#568).
- **Observability (Sentry)** — `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_DSN` (+ `SENTRY_AUTH_TOKEN`/`SENTRY_ORG`/`SENTRY_PROJECT` for sourcemaps & admin issue fetch).
- **Synthetic monitoring** — `CANARY_ORG_SLUG` (missing → the golden-path check skips every run, so nothing exercises booking→invoice→payment), optional `GOLDEN_PATH_BUDGET_MS` (default 5000).

## Set automatically — do not set by hand

`VERCEL_ENV`, `NEXT_PUBLIC_VERCEL_ENV`, `VERCEL_GIT_COMMIT_SHA`, `NEXT_RUNTIME`, `NODE_ENV`, `CI`.

## Must NOT be set in production (dev/test/demo only)

`DEMO_MOT_FIXTURES`, `HELP_DEMO_PASSWORD`, `HELP_TENANT_SLUG`, `PREVIEW_TENANT_SLUG`, `TEST_VERBOSE`, `ROOT_DOMAIN` — the checker flags these if present.

## Beyond env vars — one-time prod setup

- [ ] **Storage bucket:** the `support-shots` bucket migration (`20260706000000_support_shots_bucket.sql`) is applied to prod, or ticket screenshot uploads fail (tickets still send, just no image).
- [ ] **All migrations applied** to prod (`supabase migration list` clean).
- [ ] **Backups running** — the private backup repo's last run is green, restore test included (see [backup-restore.md](backup-restore.md), #446).
- [ ] **Canary org exists** — a dedicated organisation whose slug matches `CANARY_ORG_SLUG`, with an active service and opening hours, so the golden-path cron has something to book. It deletes everything it creates each run (#452).
- [ ] **Platform admin access** — at least one address in `PLATFORM_ADMIN_EMAILS` or a `platform_admins` row, or `/admin` is unreachable (and so is the alert test).

## Runtime verifications (do these against the deployed app)

- [ ] **Ticket devops email** — raise a support ticket in prod; confirm the email to `PLATFORM_SUPPORT_EMAIL` arrives (not just the in-app ticket).
- [ ] **Screenshot storage** — raise a ticket with the screenshot toggle on; confirm the image renders in the admin ticket detail (needs the `support-shots` bucket).
- [ ] **Auth rate limiting** — hammer the login endpoint with bad credentials; confirm you get throttled (429). If not, the Upstash vars are missing.
- [ ] **Stripe webhook** — a test payment produces a `stripe_webhook_events` row and flips the invoice to paid (see #442).
- [ ] **Stripe webhook, our own account** — a second endpoint on the same URL with **Events from: Your account**, sending `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted` and `charge.refunded`; its secret is `STRIPE_PLATFORM_WEBHOOK_SECRET`. A test AI top-up then produces a `stripe_webhook_events` row.
- [ ] **Email deliverability** — a real send passes SPF/DKIM/DMARC, and a hard bounce / complaint lands in `email_suppressions` (see [email-deliverability.md](email-deliverability.md), #444).
- [ ] **Ops alerts reach a human** — `/admin/health` → Alert rules → **Send test alert**; confirm it arrives in Slack and/or the ops inbox. No rule should show `reached nobody` in the Delivered column (#450, [ops-escalation.md](ops-escalation.md)).
