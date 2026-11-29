-- Keep the legacy queue readers internal to the admin RPCs.
ALTER FUNCTION public.get_media_queue_items_without_scan(text, text, integer, integer)
  SET SCHEMA private;
ALTER FUNCTION public.get_media_queue_stats_without_scan() SET SCHEMA private;
REVOKE EXECUTE ON FUNCTION private.get_media_queue_items_without_scan(text, text, integer, integer)
  FROM service_role;
REVOKE EXECUTE ON FUNCTION private.get_media_queue_stats_without_scan() FROM service_role;

CREATE OR REPLACE FUNCTION public.get_media_queue_items(
  p_queue_name text DEFAULT NULL,p_status text DEFAULT NULL,p_limit integer DEFAULT 100,p_offset integer DEFAULT 0
) RETURNS TABLE(
  id bigint,queue_name text,tmdb_id bigint,media_type text,language text,wikipedia_language text,dubbing_language text,
  season_number integer,episode_number integer,status text,error_message text,created_at timestamptz,read_ct integer,
  is_manual boolean,requested_by uuid,archive_reason text,archive_details text,detected_regions jsonb,candidate_sections jsonb
) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pgmq AS $$
DECLARE v_old_limit bigint;
BEGIN
  IF p_queue_name IS NOT NULL AND p_queue_name <> 'wiki_scan' THEN
    RETURN QUERY
      SELECT * FROM private.get_media_queue_items_without_scan(p_queue_name, p_status, p_limit, p_offset);
    RETURN;
  END IF;

  IF p_queue_name IS NULL THEN
    SELECT p_limit::bigint+p_offset::bigint+count(*) INTO v_old_limit FROM pgmq.q_wiki_scan;
    SELECT v_old_limit+count(*) INTO v_old_limit FROM pgmq.a_wiki_scan;
  END IF;

  RETURN QUERY
  WITH items AS (
    SELECT old_items.*
    FROM (SELECT v_old_limit AS row_limit WHERE p_queue_name IS NULL) legacy
    CROSS JOIN LATERAL private.get_media_queue_items_without_scan(
      NULL, p_status, LEAST(legacy.row_limit, 2147483647)::integer, 0
    ) old_items
    UNION ALL
    SELECT q.msg_id,'wiki_scan'::text,(q.message->>'tmdb_id')::bigint,q.message->>'media_type',
      COALESCE(q.message->>'wikipedia_language',q.message->>'language'),COALESCE(q.message->>'wikipedia_language',q.message->>'language'),
      q.message->>'dubbing_language',(q.message->>'season_number')::int,(q.message->>'episode_number')::int,
      CASE WHEN q.vt>now() THEN 'processing' ELSE 'pending' END,q.message->>'error_message',q.enqueued_at,q.read_ct,
      COALESCE((q.message->>'is_manual')::boolean,false),nullif(q.message->>'requested_by','')::uuid,NULL::text,NULL::text,NULL::jsonb,NULL::jsonb
    FROM pgmq.q_wiki_scan q
    WHERE (p_status IS NULL OR lower(trim(p_status)) IN ('','all','active','pending','processing'))
      AND (lower(trim(COALESCE(p_status,''))) NOT IN ('pending') OR q.vt<=now())
      AND (lower(trim(COALESCE(p_status,''))) NOT IN ('processing') OR q.vt>now())
    UNION ALL
    SELECT a.msg_id,'wiki_scan'::text,(a.message->>'tmdb_id')::bigint,a.message->>'media_type',
      COALESCE(a.message->>'wikipedia_language',a.message->>'language'),COALESCE(a.message->>'wikipedia_language',a.message->>'language'),
      a.message->>'dubbing_language',(a.message->>'season_number')::int,(a.message->>'episode_number')::int,
      CASE WHEN NULLIF(a.message->>'error_message','') IS NOT NULL THEN 'failed' ELSE 'completed' END,
      a.message->>'error_message',a.enqueued_at,a.read_ct,COALESCE((a.message->>'is_manual')::boolean,false),
      nullif(a.message->>'requested_by','')::uuid,a.message->>'archive_reason',a.message->>'archive_details',
      a.message->'detected_regions',a.message->'candidate_sections'
    FROM pgmq.a_wiki_scan a
    WHERE (p_status IS NULL OR lower(trim(p_status)) IN ('','all','archived','completed','failed','error'))
      AND (lower(trim(COALESCE(p_status,''))) NOT IN ('failed','error') OR NULLIF(a.message->>'error_message','') IS NOT NULL)
      AND (lower(trim(COALESCE(p_status,''))) NOT IN ('completed') OR NULLIF(a.message->>'error_message','') IS NULL)
  )
  SELECT i.* FROM items i
  WHERE p_queue_name IS NULL OR i.queue_name=p_queue_name
  ORDER BY CASE WHEN lower(trim(COALESCE(p_status,''))) IN ('archived','completed','error','failed') THEN 0
    WHEN i.status='pending' AND i.is_manual THEN 1 WHEN i.status='processing' THEN 2 WHEN i.status='pending' THEN 3 ELSE 4 END,
    i.created_at DESC
  LIMIT p_limit OFFSET p_offset;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_media_queue_stats() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pgmq AS $$
DECLARE
  v_old jsonb;
  v_scan_pending bigint;
  v_scan_processing bigint;
  v_scan_completed bigint;
  v_scan_error bigint;
  v_totals jsonb;
  v_pending bigint;
  v_processing bigint;
BEGIN
  v_old:=private.get_media_queue_stats_without_scan();
  SELECT count(*) FILTER(WHERE vt<=now()),count(*) FILTER(WHERE vt>now()) INTO v_scan_pending,v_scan_processing FROM pgmq.q_wiki_scan;
  SELECT count(*) FILTER(WHERE NULLIF(message->>'error_message','') IS NULL),count(*) FILTER(WHERE NULLIF(message->>'error_message','') IS NOT NULL)
    INTO v_scan_completed,v_scan_error FROM pgmq.a_wiki_scan;
  v_totals:=v_old->'totals';
  v_pending := COALESCE((v_totals->>'pending')::bigint, 0) + v_scan_pending;
  v_processing := COALESCE((v_totals->>'processing')::bigint, 0) + v_scan_processing;
  RETURN v_old || jsonb_build_object(
    'wiki_scan',jsonb_build_object('pending',v_scan_pending,'processing',v_scan_processing,'completed',v_scan_completed,'error',v_scan_error,'total_active',v_scan_pending+v_scan_processing),
    'totals',jsonb_build_object(
      'pending', v_pending,
      'processing', v_processing,
      'total_active', v_pending + v_processing,
      'completed',COALESCE((v_totals->>'completed')::bigint,0)+v_scan_completed,
      'error',COALESCE((v_totals->>'error')::bigint,0)+v_scan_error
    ));
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_media_queue_item(
  p_id bigint,
  p_queue_name text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_queue_name IS NULL OR p_queue_name NOT IN ('wiki_scan', 'wiki_extract', 'wiki_check', 'wiki_discovery') THEN
    RAISE EXCEPTION 'A valid queue name is required' USING ERRCODE = '22023';
  END IF;

  EXECUTE format('DELETE FROM pgmq.%I WHERE msg_id = $1', 'q_' || p_queue_name) USING p_id;
  EXECUTE format('DELETE FROM pgmq.%I WHERE msg_id = $1', 'a_' || p_queue_name) USING p_id;
  RETURN TRUE;
END;
$$;

DROP FUNCTION public.delete_media_queue_item_without_scan(bigint, text);

CREATE OR REPLACE FUNCTION public.clear_media_queue()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  TRUNCATE TABLE
    pgmq.q_wiki_extract, pgmq.a_wiki_extract,
    pgmq.q_wiki_check, pgmq.a_wiki_check,
    pgmq.q_wiki_discovery, pgmq.a_wiki_discovery,
    pgmq.q_wiki_scan, pgmq.a_wiki_scan;
  RETURN TRUE;
END;
$$;

NOTIFY pgrst, 'reload schema';
