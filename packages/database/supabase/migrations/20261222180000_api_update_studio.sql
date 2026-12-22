-- Public API: edit a studio (`studios:update`, administrators only). A rename onto another
-- studio's name (ignoring case, accents, hyphens and repeated spaces) returns the matches instead
-- of writing, under the same name lock as api_create_studio. The write itself, its validation,
-- audit row and replay by request id are controlled_save_studio's, so API and website edits stay
-- identical. Last write wins: the row is locked here and its current version handed over.
CREATE OR REPLACE FUNCTION public.api_update_studio(
  p_actor_id UUID, p_studio_id BIGINT, p_request_id UUID, p_updates JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT;
  v_name TEXT;
  v_normalized TEXT;
  v_current public.studios%ROWTYPE;
  v_after public.studios%ROWTYPE;
  v_duplicates JSONB;
  v_saved RECORD;
  v_changed BOOLEAN;
BEGIN
  SELECT users.raw_app_meta_data ->> 'role' INTO v_role FROM auth.users AS users
  WHERE users.id = p_actor_id;
  IF p_actor_id IS NULL OR v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can update a studio' USING ERRCODE = '42501';
  END IF;
  IF p_studio_id IS NULL OR p_request_id IS NULL OR p_updates IS NULL
     OR pg_catalog.jsonb_typeof(p_updates) <> 'object' OR p_updates = '{}'::JSONB THEN
    RAISE EXCEPTION 'Studio fields are invalid' USING ERRCODE = '22023';
  END IF;
  IF p_updates ? 'name' THEN
    v_name := pg_catalog.btrim(p_updates ->> 'name');
    IF pg_catalog.jsonb_typeof(p_updates -> 'name') <> 'string'
       OR pg_catalog.length(v_name) NOT BETWEEN 1 AND 200 THEN
      RAISE EXCEPTION 'Studio fields are invalid' USING ERRCODE = '22023';
    END IF;
    v_normalized := pg_catalog.regexp_replace(
      public.unaccent(pg_catalog.lower(pg_catalog.replace(v_name, '-', ' '))), '\s+', ' ', 'g');
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('studio-name:' || v_normalized, 0)
    );
  END IF;
  PERFORM pg_catalog.set_config('app.mutation_origin', 'api', TRUE);

  SELECT studio.* INTO v_current FROM public.studios AS studio
  WHERE studio.id = p_studio_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Studio not found' USING ERRCODE = 'P0002';
  END IF;

  -- A replay never refuses as a duplicate. Keeping one's own name (or restyling it) is allowed,
  -- even when the website already holds a homonym.
  IF v_normalized IS NOT NULL
     AND v_normalized IS DISTINCT FROM pg_catalog.regexp_replace(
       public.unaccent(pg_catalog.lower(pg_catalog.replace(v_current.name, '-', ' '))),
       '\s+', ' ', 'g')
     AND NOT EXISTS (
       SELECT 1 FROM public.audit_logs AS audit
       WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id
     ) THEN
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'id', match.id, 'name', match.name, 'country', match.country,
             'city', match.city, 'website_url', match.website_url
           ) ORDER BY match.id)
    INTO v_duplicates
    FROM public.studios AS match
    WHERE match.id <> p_studio_id
      AND pg_catalog.regexp_replace(
            public.unaccent(pg_catalog.lower(pg_catalog.replace(match.name, '-', ' '))),
            '\s+', ' ', 'g') = v_normalized;
    IF v_duplicates IS NOT NULL THEN
      RETURN pg_catalog.jsonb_build_object(
        'changed', FALSE, 'replayed', FALSE, 'record', NULL, 'duplicates', v_duplicates
      );
    END IF;
  END IF;

  SELECT * INTO v_saved FROM public.controlled_save_studio(
    p_actor_id, p_studio_id, v_current.updated_at, p_request_id, p_updates
  );
  SELECT audit.action = 'update' INTO v_changed FROM public.audit_logs AS audit
  WHERE audit.id = v_saved.audit_log_id;
  SELECT studio.* INTO v_after FROM public.studios AS studio WHERE studio.id = p_studio_id;

  RETURN pg_catalog.jsonb_build_object(
    'changed', v_changed, 'replayed', v_saved.replayed,
    'record', pg_catalog.to_jsonb(v_after), 'duplicates', '[]'::JSONB
  );
END;
$$;

REVOKE ALL ON FUNCTION public.api_update_studio(UUID, BIGINT, UUID, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_update_studio(UUID, BIGINT, UUID, JSONB) TO service_role;
