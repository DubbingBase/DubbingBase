-- Manual requests were stamped is_manual / priority 'high' but the workers read the media queues
-- through pgmq.read, which is strictly first-in first-out: a manual request waited behind every
-- automatic one. Workers now take priority (is_manual) messages first, and an admin can promote a
-- waiting message. This changes the claim order only; no row is rewritten by the migration itself.
--
-- Rollback (forward recovery), restoring the previous plain FIFO read:
--   CREATE OR REPLACE FUNCTION public.pop_media_queue_batch(p_queue_name text, p_vt_seconds integer, p_batch_size integer)
--   RETURNS TABLE(msg_id bigint, read_ct integer, enqueued_at timestamptz, vt timestamptz, message jsonb)
--   LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public', 'pgmq' AS $$ BEGIN
--     IF p_queue_name NOT IN ('wiki_extract', 'wiki_scan', 'wiki_check', 'wiki_discovery') THEN RAISE EXCEPTION 'Invalid queue name: %', p_queue_name; END IF;
--     IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 5 THEN RAISE EXCEPTION 'Invalid batch size'; END IF;
--     IF p_vt_seconds IS NULL OR p_vt_seconds < 1 THEN RAISE EXCEPTION 'Visibility timeout must be greater than zero'; END IF;
--     RETURN QUERY SELECT r.msg_id, r.read_ct, r.enqueued_at, r.vt, r.message FROM pgmq.read(p_queue_name, p_vt_seconds, p_batch_size) AS r;
--   END; $$;
--   (and pop_media_queue_message the same way with quantity 1 and the 3-queue check)
--   DROP FUNCTION public.prioritize_media_queue_item(bigint, text);
-- (add SET work_mem = '16MB' to both, as 20261218085751_raise_work_mem_for_queue_pops.sql does)
-- Messages already promoted keep is_manual = true; that is harmless once FIFO is restored.
--
-- Both pop functions keep the function-level work_mem = '16MB' set by
-- 20261218085751_raise_work_mem_for_queue_pops.sql: CREATE OR REPLACE resets function settings,
-- so they are restated here.

CREATE OR REPLACE FUNCTION public.pop_media_queue_batch(
  p_queue_name text, p_vt_seconds integer, p_batch_size integer
) RETURNS TABLE(msg_id bigint, read_ct integer, enqueued_at timestamptz, vt timestamptz, message jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public', 'pgmq' SET work_mem = '16MB' AS $$
DECLARE
  v_row record;
  v_taken integer := 0;
BEGIN
  IF p_queue_name NOT IN ('wiki_extract', 'wiki_scan', 'wiki_check', 'wiki_discovery') THEN RAISE EXCEPTION 'Invalid queue name: %', p_queue_name; END IF;
  IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 5 THEN RAISE EXCEPTION 'Invalid batch size'; END IF;
  IF p_vt_seconds IS NULL OR p_vt_seconds < 1 THEN RAISE EXCEPTION 'Visibility timeout must be greater than zero'; END IF;

  -- Priority messages first, then plain first-in first-out for the rest of the batch.
  FOR v_row IN SELECT * FROM pgmq.read(p_queue_name, p_vt_seconds, p_batch_size, '{"is_manual": true}'::jsonb) LOOP
    msg_id := v_row.msg_id; read_ct := v_row.read_ct; enqueued_at := v_row.enqueued_at;
    vt := v_row.vt; message := v_row.message;
    v_taken := v_taken + 1;
    RETURN NEXT;
  END LOOP;
  IF v_taken < p_batch_size THEN
    RETURN QUERY SELECT r.msg_id, r.read_ct, r.enqueued_at, r.vt, r.message
    FROM pgmq.read(p_queue_name, p_vt_seconds, p_batch_size - v_taken) AS r;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.pop_media_queue_message(p_queue_name text, p_vt_seconds integer DEFAULT 30)
RETURNS TABLE(msg_id bigint, read_ct integer, enqueued_at timestamptz, vt timestamptz, message jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public', 'pgmq' SET work_mem = '16MB' AS $$
BEGIN
  IF p_queue_name NOT IN ('wiki_extract', 'wiki_check', 'wiki_discovery') THEN
    RAISE EXCEPTION 'Invalid queue name: %', p_queue_name;
  END IF;

  RETURN QUERY
  SELECT r.msg_id, r.read_ct, r.enqueued_at, r.vt, r.message
  FROM public.pop_media_queue_batch(p_queue_name, p_vt_seconds, 1) AS r;
END;
$$;

-- Promotes a waiting message the way a manual request is promoted. Only the two queues the
-- dispatcher drains are accepted, and a message a worker already holds is left alone.
CREATE OR REPLACE FUNCTION public.prioritize_media_queue_item(p_id bigint, p_queue_name text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_updated integer;
BEGIN
  IF p_queue_name NOT IN ('wiki_scan', 'wiki_extract') THEN
    RAISE EXCEPTION 'Invalid queue name: %', p_queue_name;
  END IF;

  EXECUTE format(
    'UPDATE pgmq.%I SET message = message || %L::jsonb
     WHERE msg_id = $1 AND vt <= clock_timestamp()
       AND COALESCE((message->>''is_manual'')::boolean, false) = false',
    'q_' || p_queue_name, '{"is_manual": true, "priority": "high"}'
  ) USING p_id;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.prioritize_media_queue_item(bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prioritize_media_queue_item(bigint, text) TO service_role;
