#!/usr/bin/env bash
set -euo pipefail

export PGHOST=127.0.0.1
PGPORT="${VOICE_MERGE_TEST_DB_PORT:-$(node "$(dirname "$0")/../../../scripts/local-supabase.mjs" db-port)}"
export PGPORT
export PGDATABASE=postgres
export PGUSER=postgres
export PGPASSWORD="${VOICE_MERGE_TEST_DB_PASSWORD:-postgres}"

psql_local() {
  psql -X -qAt -v ON_ERROR_STOP=1 "$@"
}

scratch="$(mktemp -d /tmp/dubbingbase-voice-merge.XXXXXX)"
tag="Voice merge contention $(date +%s%N)"
admin_id="$(psql_local -c 'SELECT gen_random_uuid()')"
request_id="$(psql_local -c 'SELECT gen_random_uuid()')"
competing_id="$(psql_local -c 'SELECT gen_random_uuid()')"
survivor=""
donor=""
pid=""

cleanup() {
  if [[ -n "$pid" ]]; then wait "$pid" || true; fi
  if [[ -n "$survivor" && -n "$donor" ]]; then
    psql_local <<SQL
BEGIN;
ALTER TABLE public.audit_logs DISABLE TRIGGER USER;
DELETE FROM public.audit_logs WHERE user_id = '$admin_id';
DELETE FROM private.voice_actor_merge_requests WHERE user_id = '$admin_id';
DELETE FROM private.voice_actor_merge_aliases WHERE duplicate_id = $donor;
DELETE FROM public.voice_actors WHERE id IN ($survivor, $donor);
DELETE FROM auth.users WHERE id = '$admin_id';
ALTER TABLE public.audit_logs ENABLE TRIGGER USER;
COMMIT;
SQL
  fi
  rm -rf "$scratch"
}
trap cleanup EXIT

psql_local -c "INSERT INTO auth.users (id, raw_app_meta_data) VALUES ('$admin_id', '{\"role\":\"admin\"}')"
survivor="$(psql_local -c "INSERT INTO public.voice_actors (firstname, lastname) VALUES ('$tag', 'Survivor') RETURNING id")"
donor="$(psql_local -c "INSERT INTO public.voice_actors (firstname, lastname) VALUES ('$tag', 'Donor') RETURNING id")"
token="$(psql_local -c "SELECT public.preview_voice_actor_merge($survivor, ARRAY[$donor]::bigint[]) ->> 'previewToken'")"
call="public.apply_voice_actor_merge('$admin_id', '$request_id', $survivor, ARRAY[$donor]::bigint[], '$token', jsonb_build_object('lastname', $survivor), 'Contention fixture')"

psql_local >"$scratch/first" 2>&1 <<SQL &
BEGIN;
SELECT $call ->> 'replayed';
\\! touch '$scratch/ready'
SELECT pg_sleep(2);
COMMIT;
SQL
pid=$!
for _ in {1..100}; do
  [[ -f "$scratch/ready" ]] && break
  sleep 0.05
done
if [[ ! -f "$scratch/ready" ]]; then
  cat "$scratch/first" >&2
  exit 1
fi

psql_local -c "SELECT $call ->> 'replayed'" >"$scratch/replay" &
replay_pid=$!
psql_local >"$scratch/competing" <<SQL
DO \$\$
BEGIN
  PERFORM public.apply_voice_actor_merge('$admin_id', '$competing_id', $survivor,
    ARRAY[$donor]::bigint[], '$token', jsonb_build_object('lastname', $survivor), 'Competing merge');
  RAISE EXCEPTION 'a second request applied the same donors';
EXCEPTION WHEN SQLSTATE 'PT412' THEN NULL;
END;
\$\$;
SQL
wait "$replay_pid"
wait "$pid"
pid=""
grep -Fxq false "$scratch/first"
grep -Fxq true "$scratch/replay"
[[ "$(psql_local -c "SELECT count(*) FROM public.audit_logs WHERE user_id = '$admin_id'")" == 1 ]]
echo 'Concurrent overlap rejected and same-key retry replayed the committed receipt.'
