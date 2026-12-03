#!/usr/bin/env bash
# Refreshes local Supabase from production. Production is only read; everything written is local.
# Needs the production credentials SUPABASE_DB_PASSWORD and SUPABASE_ACCESS_TOKEN in the environment:
#
#   production-refresh.sh all        database and Storage files   mise run pull-production
#   production-refresh.sh database   database only                mise run reseed
#   production-refresh.sh storage    Storage files only           mise run sync-storage
#   production-refresh.sh dump       download the dump only       mise run fetch-seed
#
# A database refresh rebuilds the local schema from the migrations up to the version production runs,
# loads production's data into it, then applies the migrations production does not have yet.
set -euo pipefail
cd "$(dirname "$0")"
: "${SUPABASE_DB_PASSWORD:?Set SUPABASE_DB_PASSWORD (and SUPABASE_ACCESS_TOKEN) for production}"

PROJECT_REF=rrjgbneefiwoqvsjwzrz
DUMP=supabase/production.dump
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

# Starts the local stack and records its endpoints (LOCAL_DB_URL, LOCAL_API_URL, LOCAL_SERVICE_ROLE_KEY)
# in a file that use_local_stack reads, so later steps need no `supabase status` call of their own.
start_stack() {
  supabase start --runtime docker --preparation on-demand >/dev/null
  record_local_endpoints
}
record_local_endpoints() { node ../../scripts/local-supabase.mjs refresh-env >"$LOGS/local.env"; }
use_local_stack() {
  set -a
  source "$LOGS/local.env"
  set +a
}
start_stack_and_reset() {
  supabase start --runtime docker --preparation on-demand >/dev/null
  record_local_endpoints &
  reset_schema "$1"
  wait $!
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

# Downloads production's data in pg_dump's compressed format: the public and auth schemas, plus the
# migration history so the dump records its own schema version. Sessions, tokens and logs are left out.
# The pooler URL comes from `supabase link`; the password stays in the environment.
dump_production() {
  local url
  url=$(node -p 'const u = new URL(require("./supabase/.link.json").active_branch.pooler_url); u.port = "5432"; u.href')
  PGPASSWORD="$SUPABASE_DB_PASSWORD" pg_dump "$url" --format=custom --data-only --no-owner --no-privileges \
    --schema=public --schema=auth --schema=supabase_migrations \
    --exclude-table=auth.schema_migrations --exclude-table=auth.audit_log_entries \
    --exclude-table=auth.sessions --exclude-table=auth.refresh_tokens --exclude-table=auth.mfa_amr_claims \
    --exclude-table=auth.one_time_tokens --exclude-table=auth.flow_state \
    --file "$DUMP.partial"
  mv "$DUMP.partial" "$DUMP"
}

# The newest migration recorded in the dump.
dump_version() {
  pg_restore --data-only --schema=supabase_migrations --table=schema_migrations --file=- "$DUMP" \
    | awk '/^COPY /{copy = 1; next} /^\\\.$/{copy = 0} copy {print $1}' | sort | tail -1
}

# Rebuilds the local schema from the migrations up to VERSION. The CLI also recreates the Storage
# buckets from config.toml. This is the slow step: ~15s recreating the database, ~5s of migrations and
# ~8s waiting for Storage to restart.
reset_schema() {
  if ! compgen -G "supabase/migrations/${1}_*.sql" >/dev/null; then
    echo "Production runs migration $1, which this branch does not have. Update the branch from main." >&2
    return 1
  fi
  supabase db reset --no-seed --yes --version "$1" >/dev/null
}

# Loads the dump into a schema at the dump's version. Every dumped table is emptied first (migrations
# insert a few reference rows production also has), then the data is copied in one transaction with
# triggers and foreign-key checks off. pg_restore writes SQL for psql because a newer host pg_restore
# sends `SET transaction_timeout`, which the local Postgres 15 rejects.
load_dump() {
  local tables
  tables=$(pg_restore --list "$DUMP" | awk '$4 == "TABLE" && $5 == "DATA" && ($6 == "public" || $6 == "auth") {
    printf "%s\"%s\".\"%s\"", sep, $6, $7; sep = ", " }')
  {
    echo "SET session_replication_role = replica;"
    echo "TRUNCATE $tables CASCADE;"
    pg_restore --data-only --no-owner --no-privileges --schema=public --schema=auth --file=- "$DUMP" \
      | grep -vxF "SET transaction_timeout = 0;"
  } | psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -q -1 >/dev/null
}

# Applies the branch's migrations that production does not have yet, on top of its data.
apply_newer_migrations() {
  if [ "$(latest_migration)" != "$1" ]; then supabase migration up >/dev/null; fi
}

# The version production most likely runs: the newest migration on origin/main that this branch has.
likely_production_version() {
  local version
  version=$(comm -12 <(ls supabase/migrations | sort) \
    <(git ls-tree --name-only origin/main supabase/migrations/ 2>/dev/null | xargs -rn1 basename | sort) \
    | tail -1 | cut -d_ -f1)
  echo "${version:-$(latest_migration)}"
}

# Refreshes the database, and the Storage files too when the first argument is `with-storage`.
refresh() {
  local with_storage=false guess version pins_changed=false
  [ "${1:-}" = with-storage ] && with_storage=true
  # The schema reset takes most of the time, so it starts first, on the version production most likely
  # runs, while production is linked and read. The dump then gives the real version; a wrong guess
  # only costs a second reset.
  guess=$(likely_production_version)
  log "Resetting the local schema to migration $guess while production is read"
  background reset start_stack_and_reset "$guess"
  link_production || pins_changed=true
  if $with_storage; then background storage-download node scripts/sync-storage.mjs download; fi
  dump_production
  version=$(dump_version)
  log "Production is at migration $version; waiting for the schema"
  await reset
  use_local_stack
  if $pins_changed; then
    log "Production's service versions changed; restarting the local stack on them"
    supabase stop >/dev/null
    start_stack
    use_local_stack
    reset_schema "$version"
  elif [ "$version" != "$guess" ]; then
    log "Resetting again to migration $version"
    reset_schema "$version"
  fi
  if $with_storage; then
    await storage-download
    cat "$LOGS/storage-download.log"
    # Storage lives outside the restored schemas, so it uploads while the data loads.
    log "Loading the data while Storage objects upload"
    background storage-upload node scripts/sync-storage.mjs upload
    load_dump
    await storage-upload
    cat "$LOGS/storage-upload.log"
  else
    log "Loading the data"
    load_dump
  fi
  apply_newer_migrations "$version"
  log "Done"
}

refresh_storage() {
  background start start_stack
  link_production || true
  node scripts/sync-storage.mjs download
  await start
  use_local_stack
  supabase seed buckets --yes >/dev/null
  node scripts/sync-storage.mjs upload
  log "Done"
}

case "${1:-}" in
  all) refresh with-storage ;;
  database) refresh ;;
  storage) refresh_storage ;;
  dump)
    link_production || true
    dump_production
    ;;
  *)
    echo "Usage: production-refresh.sh all|database|storage|dump" >&2
    exit 1
    ;;
esac
