#!/usr/bin/env bash
# Backs up the Supabase database, and with --files the uploaded files too.
#   scripts/backup/backup.sh <empty output dir> [--files]
# The output holds customer data: never commit it or upload it from this public
# repo. Runbook: docs/backup-restore.md.
set -euo pipefail
: "${SUPABASE_DB_URL:?}"
out=${1:?usage: backup.sh <output dir> [--files]}
mkdir -p "$out"
dump() { npx --yes supabase@2.122.1 db dump --db-url "$SUPABASE_DB_URL" "$@"; }

dump -f "$out/schema.sql"
# latency_samples is page-timing telemetry, and most of the database's size. The
# storage tables are empty and a restore isn't allowed to write to them.
dump -f "$out/data.sql" --data-only --use-copy -x public.latency_samples,storage.buckets_vectors,storage.vector_indexes
# Migration history, so a restored project doesn't run every migration again.
dump -f "$out/history-schema.sql" --schema supabase_migrations
dump -f "$out/history-data.sql" --data-only --use-copy --schema supabase_migrations
# Our own triggers on Supabase's auth/storage tables, which the schema dump skips.
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -At -c "select pg_get_triggerdef(t.oid) || ';' from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid where not t.tgisinternal and c.relnamespace::regnamespace::text in ('auth', 'storage') and p.pronamespace::regnamespace::text not in ('auth', 'storage')" > "$out/triggers.sql"
grep -q '^COPY "public"."organizations"' "$out/data.sql" || { echo "organizations missing from the dump" >&2; exit 1; }
gzip "$out"/*.sql

if [ "${2:-}" = "--files" ]; then
  : "${SUPABASE_URL:?}" "${SUPABASE_SERVICE_ROLE_KEY:?}"
  mkdir "$out/files"
  psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -At -c "select json_build_object('path', bucket_id || '/' || name, 'type', metadata->>'mimetype') from storage.objects order by id" > "$out/files.jsonl"
  n=0
  while IFS= read -r row; do
    n=$((n + 1))
    curl -fsS --retry 3 -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
      -o "$out/files/$n" "$SUPABASE_URL/storage/v1/object/$(jq -r '.path | split("/") | map(@uri) | join("/")' <<<"$row")"
  done < "$out/files.jsonl"
  echo "$n uploaded files saved"
fi
du -sh "$out"
