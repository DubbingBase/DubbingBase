-- When each movie or show was last scanned, so the website can tell that a navigation cooldown holds
-- without calling enqueue_media_fetch_on_navigate. That RPC reads the whole wiki_scan archive for
-- one title; this reads it once for all of them, and the website keeps the answer for an hour.
-- Keys are "<media_type>:<tmdb_id>", values are epoch seconds of the latest archived scan.
CREATE FUNCTION public.get_recent_wiki_scans(p_window interval DEFAULT interval '30 days')
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_object_agg(scan.title_key, scan.last_archived_at), '{}'::jsonb)
  FROM (
    SELECT
      (a.message->>'media_type') || ':' || (a.message->>'tmdb_id') AS title_key,
      floor(extract(epoch FROM max(a.archived_at)))::bigint AS last_archived_at
    FROM pgmq.a_wiki_scan AS a
    WHERE a.archived_at > now() - p_window
      AND a.message->>'media_type' IN ('movie', 'tv')
      AND a.message->>'tmdb_id' IS NOT NULL
    GROUP BY 1
  ) AS scan;
$$;

REVOKE ALL ON FUNCTION public.get_recent_wiki_scans(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_recent_wiki_scans(interval) TO service_role;
