-- The admin queue list timed out (HTTP 500) on large archives. get_media_queue_items built every
-- archived row of every queue (JSON extraction included), sorted them all, and only then applied
-- LIMIT; with no queue filter it also asked the legacy reader for every wiki_scan row on top of the
-- requested page. Its cost grew with the archive size instead of the page size.
--
-- Each archive branch now selects only its newest p_limit + p_offset rows by enqueued_at (served by
-- the new indexes) before extracting any column. Archived rows all rank after the live queue rows,
-- or all share one rank when an archive status is requested, so the newest p_limit + p_offset rows
-- of each archive always contain the requested page. The live queues stay unbounded: they are small
-- and their manual/processing rank is not a function of created_at alone.
--
-- Results, ordering and the function signature are unchanged. private.get_media_queue_items_without_scan
-- is no longer called and is left in place. Rollback: re-apply the previous definition from
-- 20261129144349_consolidate_media_queue_admin.sql; the indexes can stay.

CREATE INDEX IF NOT EXISTS enqueued_at_idx_wiki_scan ON pgmq.a_wiki_scan (enqueued_at DESC);
CREATE INDEX IF NOT EXISTS enqueued_at_idx_wiki_extract ON pgmq.a_wiki_extract (enqueued_at DESC);
CREATE INDEX IF NOT EXISTS enqueued_at_idx_wiki_check ON pgmq.a_wiki_check (enqueued_at DESC);
CREATE INDEX IF NOT EXISTS enqueued_at_idx_wiki_discovery ON pgmq.a_wiki_discovery (enqueued_at DESC);

CREATE OR REPLACE FUNCTION public.get_media_queue_items(
  p_queue_name text DEFAULT NULL,p_status text DEFAULT NULL,p_limit integer DEFAULT 100,p_offset integer DEFAULT 0
) RETURNS TABLE(
  id bigint,queue_name text,tmdb_id bigint,media_type text,language text,wikipedia_language text,dubbing_language text,
  season_number integer,episode_number integer,status text,error_message text,created_at timestamptz,read_ct integer,
  is_manual boolean,requested_by uuid,archive_reason text,archive_details text,detected_regions jsonb,candidate_sections jsonb
) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pgmq AS $$
DECLARE
  v_status text := lower(trim(COALESCE(p_status,'')));
  v_archive_only boolean := v_status IN ('archived','completed','error','failed');
  v_include_active boolean := v_status NOT IN ('archived','completed','error','failed');
  v_include_archive boolean := v_status NOT IN ('active','pending','processing');
  -- Rows each archive must contribute: the page plus everything before it. NULL when unbounded.
  v_window bigint := CASE WHEN p_limit IS NULL THEN NULL ELSE GREATEST(p_limit,0)::bigint+GREATEST(COALESCE(p_offset,0),0)::bigint END;
BEGIN
  RETURN QUERY
  WITH items AS (
    -- Live queues
    SELECT q.msg_id,'wiki_extract'::text AS queue_name,(q.message->>'tmdb_id')::bigint AS tmdb_id,q.message->>'media_type' AS media_type,
      COALESCE(q.message->>'wikipedia_language',q.message->>'language') AS language,COALESCE(q.message->>'wikipedia_language',q.message->>'language') AS wikipedia_language,
      q.message->>'dubbing_language' AS dubbing_language,(q.message->>'season_number')::int AS season_number,(q.message->>'episode_number')::int AS episode_number,
      CASE WHEN q.vt>now() THEN 'processing' ELSE 'pending' END AS status,q.message->>'error_message' AS error_message,q.enqueued_at AS created_at,q.read_ct,
      COALESCE((q.message->>'is_manual')::boolean,false) AS is_manual,nullif(q.message->>'requested_by','')::uuid AS requested_by,
      NULL::text AS archive_reason,NULL::text AS archive_details,NULL::jsonb AS detected_regions,NULL::jsonb AS candidate_sections
    FROM pgmq.q_wiki_extract q
    WHERE v_include_active AND (p_queue_name IS NULL OR p_queue_name='wiki_extract')
      AND (v_status IN ('','all','active') OR (v_status='pending' AND q.vt<=now()) OR (v_status='processing' AND q.vt>now()))
    UNION ALL
    SELECT q.msg_id,'wiki_check'::text,(q.message->>'tmdb_id')::bigint,q.message->>'media_type',
      COALESCE(q.message->>'wikipedia_language',q.message->>'language'),COALESCE(q.message->>'wikipedia_language',q.message->>'language'),
      q.message->>'dubbing_language',(q.message->>'season_number')::int,(q.message->>'episode_number')::int,
      CASE WHEN q.vt>now() THEN 'processing' ELSE 'pending' END,q.message->>'error_message',q.enqueued_at,q.read_ct,
      COALESCE((q.message->>'is_manual')::boolean,false),nullif(q.message->>'requested_by','')::uuid,NULL::text,NULL::text,NULL::jsonb,NULL::jsonb
    FROM pgmq.q_wiki_check q
    WHERE v_include_active AND (p_queue_name IS NULL OR p_queue_name='wiki_check')
      AND (v_status IN ('','all','active') OR (v_status='pending' AND q.vt<=now()) OR (v_status='processing' AND q.vt>now()))
    UNION ALL
    SELECT q.msg_id,'wiki_discovery'::text,(q.message->>'tmdb_id')::bigint,q.message->>'media_type',
      COALESCE(q.message->>'wikipedia_language',q.message->>'language'),COALESCE(q.message->>'wikipedia_language',q.message->>'language'),
      q.message->>'dubbing_language',(q.message->>'season_number')::int,(q.message->>'episode_number')::int,
      CASE WHEN q.vt>now() THEN 'processing' ELSE 'pending' END,q.message->>'error_message',q.enqueued_at,q.read_ct,
      COALESCE((q.message->>'is_manual')::boolean,false),nullif(q.message->>'requested_by','')::uuid,NULL::text,NULL::text,NULL::jsonb,NULL::jsonb
    FROM pgmq.q_wiki_discovery q
    WHERE v_include_active AND (p_queue_name IS NULL OR p_queue_name='wiki_discovery')
      AND (v_status IN ('','all','active') OR (v_status='pending' AND q.vt<=now()) OR (v_status='processing' AND q.vt>now()))
    UNION ALL
    SELECT q.msg_id,'wiki_scan'::text,(q.message->>'tmdb_id')::bigint,q.message->>'media_type',
      COALESCE(q.message->>'wikipedia_language',q.message->>'language'),COALESCE(q.message->>'wikipedia_language',q.message->>'language'),
      q.message->>'dubbing_language',(q.message->>'season_number')::int,(q.message->>'episode_number')::int,
      CASE WHEN q.vt>now() THEN 'processing' ELSE 'pending' END,q.message->>'error_message',q.enqueued_at,q.read_ct,
      COALESCE((q.message->>'is_manual')::boolean,false),nullif(q.message->>'requested_by','')::uuid,NULL::text,NULL::text,NULL::jsonb,NULL::jsonb
    FROM pgmq.q_wiki_scan q
    WHERE v_include_active AND (p_queue_name IS NULL OR p_queue_name='wiki_scan')
      AND (v_status IN ('','all','active') OR (v_status='pending' AND q.vt<=now()) OR (v_status='processing' AND q.vt>now()))
    UNION ALL
    -- Archives: pick the newest rows first, extract their columns afterwards.
    SELECT a.msg_id,'wiki_extract'::text,(a.message->>'tmdb_id')::bigint,a.message->>'media_type',
      COALESCE(a.message->>'wikipedia_language',a.message->>'language'),COALESCE(a.message->>'wikipedia_language',a.message->>'language'),
      a.message->>'dubbing_language',(a.message->>'season_number')::int,(a.message->>'episode_number')::int,
      CASE WHEN NULLIF(a.message->>'error_message','') IS NOT NULL THEN 'failed' ELSE 'completed' END,
      a.message->>'error_message',a.enqueued_at,a.read_ct,COALESCE((a.message->>'is_manual')::boolean,false),
      nullif(a.message->>'requested_by','')::uuid,NULL::text,NULL::text,NULL::jsonb,NULL::jsonb
    FROM (
      SELECT x.* FROM pgmq.a_wiki_extract x
      WHERE v_include_archive AND (p_queue_name IS NULL OR p_queue_name='wiki_extract')
        AND (v_status IN ('','all','archived')
          OR (v_status IN ('failed','error') AND NULLIF(x.message->>'error_message','') IS NOT NULL)
          OR (v_status='completed' AND NULLIF(x.message->>'error_message','') IS NULL))
      ORDER BY x.enqueued_at DESC LIMIT v_window
    ) a
    UNION ALL
    SELECT a.msg_id,'wiki_check'::text,(a.message->>'tmdb_id')::bigint,a.message->>'media_type',
      COALESCE(a.message->>'wikipedia_language',a.message->>'language'),COALESCE(a.message->>'wikipedia_language',a.message->>'language'),
      a.message->>'dubbing_language',(a.message->>'season_number')::int,(a.message->>'episode_number')::int,
      CASE WHEN NULLIF(a.message->>'error_message','') IS NOT NULL THEN 'failed' ELSE 'completed' END,
      a.message->>'error_message',a.enqueued_at,a.read_ct,COALESCE((a.message->>'is_manual')::boolean,false),
      nullif(a.message->>'requested_by','')::uuid,a.message->>'archive_reason',a.message->>'archive_details',
      a.message->'detected_regions',a.message->'candidate_sections'
    FROM (
      SELECT x.* FROM pgmq.a_wiki_check x
      WHERE v_include_archive AND (p_queue_name IS NULL OR p_queue_name='wiki_check')
        AND (v_status IN ('','all','archived')
          OR (v_status IN ('failed','error') AND NULLIF(x.message->>'error_message','') IS NOT NULL)
          OR (v_status='completed' AND NULLIF(x.message->>'error_message','') IS NULL))
      ORDER BY x.enqueued_at DESC LIMIT v_window
    ) a
    UNION ALL
    SELECT a.msg_id,'wiki_discovery'::text,(a.message->>'tmdb_id')::bigint,a.message->>'media_type',
      COALESCE(a.message->>'wikipedia_language',a.message->>'language'),COALESCE(a.message->>'wikipedia_language',a.message->>'language'),
      a.message->>'dubbing_language',(a.message->>'season_number')::int,(a.message->>'episode_number')::int,
      CASE WHEN NULLIF(a.message->>'error_message','') IS NOT NULL THEN 'failed' ELSE 'completed' END,
      a.message->>'error_message',a.enqueued_at,a.read_ct,COALESCE((a.message->>'is_manual')::boolean,false),
      nullif(a.message->>'requested_by','')::uuid,NULL::text,NULL::text,NULL::jsonb,NULL::jsonb
    FROM (
      SELECT x.* FROM pgmq.a_wiki_discovery x
      WHERE v_include_archive AND (p_queue_name IS NULL OR p_queue_name='wiki_discovery')
        AND (v_status IN ('','all','archived')
          OR (v_status IN ('failed','error') AND NULLIF(x.message->>'error_message','') IS NOT NULL)
          OR (v_status='completed' AND NULLIF(x.message->>'error_message','') IS NULL))
      ORDER BY x.enqueued_at DESC LIMIT v_window
    ) a
    UNION ALL
    SELECT a.msg_id,'wiki_scan'::text,(a.message->>'tmdb_id')::bigint,a.message->>'media_type',
      COALESCE(a.message->>'wikipedia_language',a.message->>'language'),COALESCE(a.message->>'wikipedia_language',a.message->>'language'),
      a.message->>'dubbing_language',(a.message->>'season_number')::int,(a.message->>'episode_number')::int,
      CASE WHEN NULLIF(a.message->>'error_message','') IS NOT NULL THEN 'failed' ELSE 'completed' END,
      a.message->>'error_message',a.enqueued_at,a.read_ct,COALESCE((a.message->>'is_manual')::boolean,false),
      nullif(a.message->>'requested_by','')::uuid,a.message->>'archive_reason',a.message->>'archive_details',
      a.message->'detected_regions',a.message->'candidate_sections'
    FROM (
      SELECT x.* FROM pgmq.a_wiki_scan x
      WHERE v_include_archive AND (p_queue_name IS NULL OR p_queue_name='wiki_scan')
        AND (v_status IN ('','all','archived')
          OR (v_status IN ('failed','error') AND NULLIF(x.message->>'error_message','') IS NOT NULL)
          OR (v_status='completed' AND NULLIF(x.message->>'error_message','') IS NULL))
      ORDER BY x.enqueued_at DESC LIMIT v_window
    ) a
  )
  SELECT i.* FROM items i
  ORDER BY CASE WHEN v_archive_only THEN 0
    WHEN i.status='pending' AND i.is_manual THEN 1 WHEN i.status='processing' THEN 2 WHEN i.status='pending' THEN 3 ELSE 4 END,
    i.created_at DESC
  LIMIT p_limit OFFSET p_offset;
END;
$$;

REVOKE ALL ON FUNCTION public.get_media_queue_items(text,text,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_media_queue_items(text,text,integer,integer) TO service_role;
