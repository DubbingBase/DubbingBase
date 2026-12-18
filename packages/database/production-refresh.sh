#!/usr/bin/env bash
# Refreshes the local Supabase database and Storage files from production (`mise run pull-production`).
# Production is only read; everything written is local. Needs the production credentials
# SUPABASE_DB_PASSWORD and SUPABASE_ACCESS_TOKEN in the environment.
#
# It rebuilds the local schema from the migrations up to the version production runs, loads
# production's data into it, copies production's Storage files, then applies the migrations
# production does not have yet.
set -euo pipefail
cd "$(dirname "$0")"
case "${1:-}" in
  "") from_cache=false ;;
  --from-cache) from_cache=true; shift ;;
  *) echo "Usage: $0 [--from-cache]" >&2; exit 2 ;;
esac
if [ "$#" -ne 0 ]; then
  echo "Usage: $0 [--from-cache]" >&2
  exit 2
fi

PROJECT_REF=rrjgbneefiwoqvsjwzrz
DUMP=supabase/production.dump
STORAGE_CACHE=supabase/.storage-cache
CACHE_INCOMPLETE=$STORAGE_CACHE/refresh-incomplete
STARTED=$EPOCHREALTIME
LOGS=$(mktemp -d)
trap 'rm -rf "$LOGS"' EXIT

log() { awk -v a="$STARTED" -v b="$EPOCHREALTIME" -v m="$*" 'BEGIN { printf "[%5.1fs] %s\n", b - a, m }'; }
supabase() { pnpm exec supabase "$@"; }
latest_migration() { ls supabase/migrations | sort | tail -1 | cut -d_ -f1; }

# Runs a step in the background; `await NAME` waits for it and stops with its log if it failed.
declare -A PIDS
background() {
  local name=$1
  shift
  "$@" >"$LOGS/$name.log" 2>&1 &
  PIDS[$name]=$!
}
await() {
  wait "${PIDS[$1]}" || {
    echo "$1 failed:" >&2
    cat "$LOGS/$1.log" >&2
    exit 1
  }
}

# Reuse an available worktree stack. Starting an already-running stack can reconcile unrelated
# services and time out under Docker load. A cold refresh only needs database, REST, Auth and Storage.
prepare_local_stack() {
  if record_local_endpoints; then return; fi

  # The CLI puts structured errors and successful status output on stdout. Forward errors only.
  supabase start --runtime docker --preparation on-demand \
    --exclude realtime,functions,studio,analytics,pooler \
    | awk '/"_tag":"Error"/ {print > "/dev/stderr"}'
  record_local_endpoints
}
record_local_endpoints() { node ../../scripts/local-supabase.mjs refresh-env >"$LOGS/local.env"; }
use_local_stack() {
  set -a
  source "$LOGS/local.env"
  set +a
}

# Links the CLI to production. The link pins production's service versions in supabase.lock; returns
# non-zero when that changed the pins, so the caller can restart the local stack on them.
link_production() {
  local before
  before=$(sha256sum supabase/supabase.lock 2>/dev/null || true)
  supabase link --project-ref "$PROJECT_REF" >"$LOGS/link.log" 2>&1 || {
    cat "$LOGS/link.log" >&2
    exit 1
  }
  [ "$before" = "$(sha256sum supabase/supabase.lock 2>/dev/null || true)" ]
}

# Include only the Auth tables needed for local accounts and application foreign keys. Hosted
# provider configuration and session state evolve independently of application migrations.
# Include migration history so the data archive records its own application schema version.
# The pooler URL comes from `supabase link`; the password stays in the environment.
dump_production() {
  local url
  url=$(node -p 'const u = new URL(require("./supabase/.link.json").active_branch.pooler_url); u.port = "5432"; u.href')
  PGPASSWORD="$SUPABASE_DB_PASSWORD" pg_dump "$url" --format=custom --data-only --no-owner --no-privileges \
    --strict-names --table='public.*' --table=auth.users --table=auth.identities \
    --table=supabase_migrations.schema_migrations \
    --file "$DUMP.partial"
  mv "$DUMP.partial" "$DUMP"
}

# The migrations recorded in the archive, in application order.
dump_migrations() {
  pg_restore --data-only --schema=supabase_migrations --table=schema_migrations --file=- "$DUMP" \
    | awk '/^COPY /{copy = 1; next} /^\\\.$/{copy = 0} copy {print $1}' | LC_ALL=C sort
}

# Validate the actual archive's Auth column lists against the running local Auth schema
# before resetting local data. Only COPY headers become SQL, never record contents.
check_auth_columns() {
  local checks
  checks=$(pg_restore --data-only --schema=auth --file=- "$DUMP" | awk '
    copying { if ($0 == "\\.") copying = 0; next }
    /^COPY / {
      copying = 1
      if ($2 != "auth.users" && $2 != "auth.identities") next
      columns = $0
      sub(/^COPY [^ ]+ \(/, "", columns)
      sub(/\) FROM stdin;$/, "", columns)
      printf "SELECT %s FROM %s LIMIT 0;\n", columns, $2
      seen[$2] = 1
    }
    END { if (!seen["auth.users"] || !seen["auth.identities"]) exit 1 }
  ') || {
    echo "Production archive is missing the Auth account tables or could not be read." >&2
    return 1
  }
  if ! psql "$LOCAL_DB_URL" -X -v ON_ERROR_STOP=1 -q -c "$checks" >/dev/null; then
    echo "Local Auth schema is incompatible with the production account data. Check the local Auth service version before retrying." >&2
    return 1
  fi
}

# Rebuilds the local schema from the migrations up to VERSION.
reset_schema() {
  if ! supabase db reset --no-seed --yes --version "$1" >"$LOGS/reset.log" 2>&1; then
    cat "$LOGS/reset.log" >&2
    return 1
  fi
}

# Loads the dump into a schema at the dump's version. Every dumped table is emptied first (migrations
# insert a few reference rows production also has), then the data is copied in one transaction with
# triggers and foreign-key checks off. pg_restore writes SQL for psql because a newer host pg_restore
# sends `SET transaction_timeout`, which the local Postgres 15 rejects.
load_dump() {
  local tables
  tables=$(pg_restore --list "$DUMP" | awk '$4 == "TABLE" && $5 == "DATA" && ($6 == "public" || $6 == "auth") {
    printf "%s\"%s\".\"%s\"", sep, $6, $7; sep = ", " }')
  # Emit COMMIT only after the entire SQL stream was generated successfully. psql rolls back
  # an open transaction if pg_restore fails between COPY statements.
  {
    echo "BEGIN;"
    echo "SET LOCAL session_replication_role = replica;"
    echo "TRUNCATE $tables CASCADE;"
    pg_restore --data-only --no-owner --no-privileges --schema=public --schema=auth --file=- "$DUMP" \
      | grep -vxF "SET transaction_timeout = 0;" || exit 1
    echo "COMMIT;"
  } | psql "$LOCAL_DB_URL" -X -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -q >/dev/null
}

# Applies the branch's migrations that production does not have yet, on top of its data.
apply_newer_migrations() {
  if [ "$(latest_migration)" != "$1" ]; then supabase migration up >/dev/null; fi
}

# An absent history after an interrupted reset is a mismatch. A query failure is an error
# and must not trigger a reset on its own.
local_migrations() {
  psql "$LOCAL_DB_URL" -X -v ON_ERROR_STOP=1 -Atq <<'SQL'
SELECT 'SELECT version FROM supabase_migrations.schema_migrations ORDER BY version COLLATE "C"'
WHERE to_regclass('supabase_migrations.schema_migrations') IS NOT NULL
\gexec
SQL
}

restore_local() {
  local applied_migrations
  use_local_stack
  check_auth_columns
  applied_migrations=$(local_migrations)

  if [ "$applied_migrations" = "$archive_migrations" ]; then
    log "Local migration history matches $version; reusing the schema"
  else
    log "Resetting the local schema to migration $version"
    reset_schema "$version"
    applied_migrations=$(local_migrations)
    if [ "$applied_migrations" != "$archive_migrations" ]; then
      echo "Local migrations do not match the archive after reset." >&2
      return 1
    fi
  fi

  log "Loading the database archive"
  load_dump
  apply_newer_migrations "$version"

  # A reset can leave Storage without the configured buckets. Seed them before uploading.
  log "Preparing local Storage buckets"
  supabase seed buckets
  log "Restoring cached Storage objects"
  node scripts/sync-storage.mjs upload
  log "Done"
}

if $from_cache; then
  if [ -e "$CACHE_INCOMPLETE" ] || [ ! -s "$DUMP" ] || [ ! -s "$STORAGE_CACHE/objects.json" ]; then
    echo "A completed database and Storage download is required. Run a normal refresh first." >&2
    exit 1
  fi
  log "Using the cached production archive and Storage index"
  background stack prepare_local_stack
else
  : "${SUPABASE_DB_PASSWORD:?Set SUPABASE_DB_PASSWORD (and SUPABASE_ACCESS_TOKEN) for production}"
  : "${SUPABASE_ACCESS_TOKEN:?Set SUPABASE_ACCESS_TOKEN for production}"
  log "Linking production and preparing the local stack"
  pins_changed=false
  link_production || pins_changed=true
  if $pins_changed; then
    # Stopping is not enough: a volume already migrated by a newer service (for example Storage)
    # refuses to start on older pins, and downgrades do not restore the old schema. The refresh
    # replaces the local database and Storage files anyway, so recreate the stack on the new pins.
    log "Production's service versions changed; recreating the local stack on them"
    supabase stack destroy --yes >/dev/null
  fi
  background stack prepare_local_stack
  mkdir -p "$STORAGE_CACHE"
  touch "$CACHE_INCOMPLETE"
  background storage-download node scripts/sync-storage.mjs download
  dump_production
  await storage-download
  rm -f "$CACHE_INCOMPLETE"
  cat "$LOGS/storage-download.log"
fi

archive_migrations=$(dump_migrations)
version=${archive_migrations##*$'\n'}
branch_migrations=$(printf '%s\n' supabase/migrations/*.sql |
  sed -nE 's|^supabase/migrations/([0-9]{14})_.*\.sql$|\1|p' |
  LC_ALL=C sort |
  awk -v checkpoint="$version" '$0 <= checkpoint')
if [[ ! "$version" =~ ^[0-9]{14}$ ]] || [ "$branch_migrations" != "$archive_migrations" ]; then
  echo "This branch's migrations through the production checkpoint do not match the archive. Update from main and refresh again." >&2
  exit 1
fi
log "Waiting for local Supabase at migration checkpoint $version"
await stack
restore_local
