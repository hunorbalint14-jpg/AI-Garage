# Backup and restore

Supabase's Free plan has no automatic backups, so we take our own (#446).
On Pro, Supabase keeps 7 days of daily database backups, but never the uploaded
files, so keep the Sunday run either way.

| When (UTC) | What | Kept |
|---|---|---|
| Nightly, 02:23 | Database: every table, logins, migration history | 14 days |
| Sundays, 02:53, or by hand | Database + uploaded files, then a restore test into an empty throwaway Supabase | 13 days |

Up to a day of data can be lost, and up to a week of uploaded files.

The scripts are in [`scripts/backup/`](../scripts/backup). The backups hold
customer data and this repo is public, so the job runs in a **separate private
repo**, which checks out the scripts from here.

## Setup (once)

1. Create a private repo and add [`scripts/backup/workflow.yml`](../scripts/backup/workflow.yml)
   to it as `.github/workflows/backup.yml`.
2. In that repo, Settings → Secrets and variables → Actions, add:
   - `SUPABASE_DB_URL`: Supabase → Connect → **Session pooler** connection string,
     with the database password filled in (percent-encode any symbols in it).
     GitHub can't reach the direct connection, which is IPv6 only.
   - `SUPABASE_URL`: the project URL.
   - `SUPABASE_SERVICE_ROLE_KEY`: the service-role key.
3. Actions → Backup → **Run workflow**. It must finish green, restore test included.

## Restore after data loss

Always into a **new, empty** project; the script refuses one that has our tables.

1. Create a Supabase project in the same region. Don't connect it to GitHub yet.
2. Private repo → Actions → Backup → the run to use → download its artifact and
   unzip it. A `database-…` one has no uploaded files: restore the newest `full-…`
   one's `files/` and `files.jsonl` with it, by copying both into its folder.
3. From this repo, with `psql`, `jq` and `curl` installed:

   ```bash
   export SUPABASE_DB_URL='<new project, session pooler>'
   export SUPABASE_URL='https://<new ref>.supabase.co'
   export SUPABASE_SERVICE_ROLE_KEY='<new project key>'
   scripts/backup/restore.sh <unzipped folder>
   ```

   It prints how many garages, customers, invoices and logins came back.
4. Set the auth settings again (site URL, redirect URLs, email/SMTP): they live
   in the dashboard, not the database.
5. Point Vercel's Supabase variables at the new project and redeploy. Keep the
   same `APP_ENCRYPTION_KEY`, or the stored accounting connections can't be read.
   Everyone has to sign in again.
6. Update the three secrets in the private repo.

Not in the backup: `latency_samples` (page-timing telemetry), dashboard settings,
and the environment variables in Vercel.

## Restore tests

| Date | From → to | Result |
|---|---|---|
| 2026-12-23 | Local stack with the demo garage → empty local stack | 2 s. Row counts, access rules, function permissions and triggers matched; staff login and a stored file worked |
| 2026-12-27 | Production → throwaway stack | 5 s, inside a 4-minute backup run. Garages, customers, invoices, logins and uploaded files all matched the live counts |
