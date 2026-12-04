-- Queue a title for the Wikipedia dubbing discovery when a visitor opens its page, unless a scan
-- of that title was archived within the cooldown. enqueue_media_fetch only refuses a title that is
-- still in the queue, so a popular title whose scan found nothing would be queued again by every
-- later visit, forever. The archive of finished scans is the memory of what was already tried.
-- Returns the new queue message id, or NULL while the cooldown holds. A title that is still in the
-- queue raises the same "already in the wiki_scan queue" error as enqueue_media_fetch.
CREATE FUNCTION public.enqueue_media_fetch_on_navigate(
  p_tmdb_id bigint,
  p_media_type text,
  p_cooldown interval DEFAULT interval '30 days'
) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_media_type NOT IN ('movie', 'tv', 'video_game') THEN
    RAISE EXCEPTION 'Invalid media type for navigation enqueue: %', p_media_type;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pgmq.a_wiki_scan a
    WHERE (a.message->>'tmdb_id')::bigint = p_tmdb_id
      AND a.message->>'media_type' = p_media_type
      AND a.archived_at > now() - p_cooldown
  ) THEN
    RETURN NULL;
  END IF;

  RETURN public.enqueue_media_fetch(p_tmdb_id, p_media_type);
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_media_fetch_on_navigate(bigint, text, interval)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_media_fetch_on_navigate(bigint, text, interval)
  TO service_role;
