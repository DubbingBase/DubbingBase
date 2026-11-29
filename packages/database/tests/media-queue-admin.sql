BEGIN;

DO $$
DECLARE
  queue_name text;
  table_prefix text;
  item_count bigint;
  stats jsonb;
  fixture_id constant bigint := 9223372036854775806;
  fixture_message constant jsonb := '{"tmdb_id":123,"media_type":"movie","wikipedia_language":"en"}';
BEGIN
  FOREACH queue_name IN ARRAY ARRAY['wiki_scan', 'wiki_extract', 'wiki_check', 'wiki_discovery'] LOOP
    FOREACH table_prefix IN ARRAY ARRAY['q_', 'a_'] LOOP
      EXECUTE format('INSERT INTO pgmq.%I (msg_id, vt, message) OVERRIDING SYSTEM VALUE VALUES ($1, now(), $2)', table_prefix || queue_name)
        USING fixture_id, fixture_message;
    END LOOP;
  END LOOP;

  IF has_function_privilege('anon', 'public.clear_media_queue()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.delete_media_queue_item(bigint,text)', 'EXECUTE')
    OR has_function_privilege('service_role', 'private.get_media_queue_stats_without_scan()', 'EXECUTE')
    OR to_regprocedure('public.delete_media_queue_item_without_scan(bigint,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'Queue RPC permissions or legacy helper visibility changed unexpectedly';
  END IF;

  SET LOCAL ROLE service_role;
  stats := public.get_media_queue_stats();

  IF NOT EXISTS (SELECT 1 FROM public.get_media_queue_items('wiki_scan', 'active', NULL, 0) WHERE id = fixture_id)
    OR NOT EXISTS (SELECT 1 FROM public.get_media_queue_items(NULL, 'archived', NULL, 0)
                   WHERE id = fixture_id AND get_media_queue_items.queue_name = 'wiki_scan')
    OR NOT EXISTS (SELECT 1 FROM public.get_media_queue_items('wiki_extract', 'active', NULL, 0) WHERE id = fixture_id)
    OR COALESCE((stats->'wiki_scan'->>'pending')::bigint, 0) < 1
    OR (stats->'totals'->>'total_active')::bigint IS DISTINCT FROM
      ((stats->'totals'->>'pending')::bigint + (stats->'totals'->>'processing')::bigint) THEN
    RAISE EXCEPTION 'Queue listing or stats omitted a fixture';
  END IF;

  BEGIN
    PERFORM public.delete_media_queue_item(fixture_id);
    RAISE EXCEPTION 'Delete accepted a missing queue name';
  EXCEPTION WHEN invalid_parameter_value THEN
    NULL;
  END;

  BEGIN
    PERFORM public.delete_media_queue_item(fixture_id, 'unknown');
    RAISE EXCEPTION 'Delete accepted an unknown queue name';
  EXCEPTION WHEN invalid_parameter_value THEN
    NULL;
  END;

  PERFORM public.delete_media_queue_item(fixture_id, 'wiki_scan');
  RESET ROLE;

  IF EXISTS (SELECT 1 FROM pgmq.q_wiki_scan WHERE msg_id = fixture_id)
    OR EXISTS (SELECT 1 FROM pgmq.a_wiki_scan WHERE msg_id = fixture_id)
    OR NOT EXISTS (SELECT 1 FROM pgmq.q_wiki_extract WHERE msg_id = fixture_id)
    OR NOT EXISTS (SELECT 1 FROM pgmq.a_wiki_extract WHERE msg_id = fixture_id) THEN
    RAISE EXCEPTION 'Queue delete failed to isolate matching message IDs';
  END IF;

  INSERT INTO pgmq.q_wiki_scan (msg_id, vt, message) OVERRIDING SYSTEM VALUE VALUES (fixture_id, now(), fixture_message);
  INSERT INTO pgmq.a_wiki_scan (msg_id, vt, message) OVERRIDING SYSTEM VALUE VALUES (fixture_id, now(), fixture_message);

  SET LOCAL ROLE service_role;
  PERFORM public.clear_media_queue();
  IF (public.get_media_queue_stats()->'totals'->>'total_active')::bigint IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'Cleared queues must report zero active items';
  END IF;
  RESET ROLE;

  FOREACH queue_name IN ARRAY ARRAY['wiki_scan', 'wiki_extract', 'wiki_check', 'wiki_discovery'] LOOP
    FOREACH table_prefix IN ARRAY ARRAY['q_', 'a_'] LOOP
      EXECUTE format('SELECT count(*) FROM pgmq.%I', table_prefix || queue_name) INTO item_count;
      IF item_count <> 0 THEN
        RAISE EXCEPTION 'Clear left items in %', table_prefix || queue_name;
      END IF;
    END LOOP;
  END LOOP;
END;
$$;

ROLLBACK;
