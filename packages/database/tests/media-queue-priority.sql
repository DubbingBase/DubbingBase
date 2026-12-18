-- Run only against an isolated local database after applying all migrations.
-- Workers take priority (is_manual) messages first, and an admin can promote a waiting message.
-- Everything rolls back.
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  v_queue TEXT;
  v_marker TEXT;
  first_id BIGINT; second_id BIGINT; manual_id BIGINT; late_id BIGINT; promoted_id BIGINT;
  popped BIGINT[];
BEGIN
  FOREACH v_queue IN ARRAY ARRAY['wiki_scan', 'wiki_extract'] LOOP
    -- Park whatever is already waiting so the batches below only see this test's messages.
    EXECUTE format('UPDATE pgmq.%I SET vt = now() + interval ''1 day''', 'q_' || v_queue);

    first_id := pgmq.send(v_queue, '{"tmdb_id": 1, "media_type": "movie"}'::jsonb);
    second_id := pgmq.send(v_queue, '{"tmdb_id": 2, "media_type": "movie", "is_manual": false}'::jsonb);
    manual_id := pgmq.send(v_queue, '{"tmdb_id": 3, "media_type": "movie", "is_manual": true}'::jsonb);
    late_id := pgmq.send(v_queue, '{"tmdb_id": 4, "media_type": "movie"}'::jsonb);

    -- A priority message sent later is claimed before older ordinary ones; the rest stay FIFO.
    SELECT array_agg(p.msg_id ORDER BY p.ord) INTO popped
    FROM public.pop_media_queue_batch(v_queue, 30, 3)
      WITH ORDINALITY AS p(msg_id, read_ct, enqueued_at, vt, message, ord);
    IF popped IS DISTINCT FROM ARRAY[manual_id, first_id, second_id] THEN
      RAISE EXCEPTION '% batch order wrong: %', v_queue, popped;
    END IF;

    -- A message a worker already holds is not promoted.
    IF public.prioritize_media_queue_item(first_id, v_queue) THEN
      RAISE EXCEPTION '% a message held by a worker was promoted', v_queue;
    END IF;

    -- A waiting message sent after the ordinary one is promoted once, then claimed first.
    promoted_id := pgmq.send(v_queue, '{"tmdb_id": 5, "media_type": "movie"}'::jsonb);
    IF NOT public.prioritize_media_queue_item(promoted_id, v_queue) THEN
      RAISE EXCEPTION '% a waiting message could not be promoted', v_queue;
    END IF;
    IF public.prioritize_media_queue_item(promoted_id, v_queue) THEN
      RAISE EXCEPTION '% a priority message was promoted twice', v_queue;
    END IF;
    EXECUTE format('SELECT message->>''priority'' FROM pgmq.%I WHERE msg_id = $1', 'q_' || v_queue)
      INTO v_marker USING promoted_id;
    IF v_marker IS DISTINCT FROM 'high' THEN RAISE EXCEPTION '% priority marker not written', v_queue; END IF;

    SELECT array_agg(p.msg_id ORDER BY p.ord) INTO popped
    FROM public.pop_media_queue_batch(v_queue, 30, 2)
      WITH ORDINALITY AS p(msg_id, read_ct, enqueued_at, vt, message, ord);
    IF popped IS DISTINCT FROM ARRAY[promoted_id, late_id] THEN
      RAISE EXCEPTION '% promoted message was not claimed first: %', v_queue, popped;
    END IF;
  END LOOP;

  -- The single-message pop used by extraction follows the same order.
  EXECUTE 'UPDATE pgmq.q_wiki_extract SET vt = now() + interval ''1 day''';
  first_id := pgmq.send('wiki_extract', '{"tmdb_id": 6, "media_type": "movie"}'::jsonb);
  manual_id := pgmq.send('wiki_extract', '{"tmdb_id": 7, "media_type": "movie", "is_manual": true}'::jsonb);
  SELECT p.msg_id INTO second_id FROM public.pop_media_queue_message('wiki_extract', 30) AS p;
  IF second_id IS DISTINCT FROM manual_id THEN RAISE EXCEPTION 'pop_media_queue_message ignored priority'; END IF;

  -- Legacy queues are refused, and only the service role may promote.
  BEGIN
    PERFORM public.prioritize_media_queue_item(1, 'wiki_check');
    RAISE EXCEPTION 'legacy queue was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Invalid queue name%' THEN RAISE; END IF;
  END;
  IF has_function_privilege('authenticated', 'public.prioritize_media_queue_item(bigint, text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.prioritize_media_queue_item(bigint, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'prioritize_media_queue_item must be service_role only';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.prioritize_media_queue_item(bigint, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role cannot prioritize';
  END IF;
END $$;

ROLLBACK;
