#!/usr/bin/env bash
# Restores a backup made by backup.sh into a NEW, EMPTY Supabase project.
#   scripts/backup/restore.sh <backup dir>
# Files are restored when the backup has them. Runbook: docs/backup-restore.md.
set -euo pipefail
: "${SUPABASE_DB_URL:?}"
in=${1:?usage: restore.sh <backup dir>}
sql() { psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -q "$@"; }

if [ "$(sql -At -c "select to_regclass('public.organizations') is not null")" != "f" ]; then
  echo "This project already has the app's tables. Restore into a new, empty project." >&2
  exit 1
fi
{
  # New projects grant anon and authenticated everything created in public, which
  # would open our service-role-only functions. The dump carries the real grants.
  for kind in functions tables sequences; do
    echo "alter default privileges in schema public revoke all on $kind from anon, authenticated, service_role;"
  done
  zcat "$in/schema.sql.gz"
  # Load rows as they were: no triggers, no foreign-key order.
  echo "set session_replication_role = replica;"
  # Skip Supabase's own tables that have no rows: this project may be on another
  # version of them, with columns or whole tables missing.
  zcat "$in/data.sql.gz" | sed -E '/^COPY "(auth|storage)"\..* FROM stdin;$/{N;/\n\\\.$/d}'
  zcat "$in/history-schema.sql.gz" "$in/history-data.sql.gz" "$in/triggers.sql.gz"
} | sql --single-transaction -o /dev/null

if [ -f "$in/files.jsonl" ]; then
  : "${SUPABASE_URL:?}" "${SUPABASE_SERVICE_ROLE_KEY:?}"
  n=0
  while IFS= read -r row; do
    n=$((n + 1))
    curl -fsS --retry 3 -o /dev/null -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
      -H "x-upsert: true" -H "Content-Type: $(jq -r '.type // "application/octet-stream"' <<<"$row")" \
      --data-binary "@$in/files/$n" "$SUPABASE_URL/storage/v1/object/$(jq -r '.path | split("/") | map(@uri) | join("/")' <<<"$row")"
  done < "$in/files.jsonl"
  echo "$n uploaded files restored"
fi
sql -At -c "select 'restored: ' || (select count(*) from public.organizations) || ' garages, ' || (select count(*) from public.customers) || ' customers, ' || (select count(*) from public.invoices) || ' invoices, ' || (select count(*) from auth.users) || ' logins'"
