-- Public API: create studios (`studios:create`) and, in a follow-up, replace their logo
-- (`studios:update`, administrators only).
ALTER TABLE public.api_tokens DROP CONSTRAINT api_tokens_scopes_check;

ALTER TABLE public.api_tokens ADD CONSTRAINT api_tokens_scopes_check CHECK (
  cardinality(scopes) > 0
  AND scopes <@ ARRAY[
    'voice-actors:read', 'voice-actors:create', 'voice-actors:update', 'voice-actors:merge',
    'projects:create', 'casting:contribute', 'credits:read', 'credits:create', 'credits:update', 'credits:merge', 'credits:delete',
    'characters:read', 'characters:create', 'characters:update',
    'studios:create', 'studios:update'
  ]::text[]
);

-- Existing tokens that may already add credits (`credits:create`) may also create studios, and
-- tokens that may already overwrite voice actors (`voice-actors:update`, administrators only)
-- may also replace studio logos. Trusted-editor tokens hold a single project scope and are untouched.
UPDATE public.api_tokens
SET scopes = scopes || ARRAY['studios:create']::text[]
WHERE 'credits:create' = ANY (scopes)
  AND NOT trusted_issued
  AND NOT ('studios:create' = ANY (scopes));

UPDATE public.api_tokens
SET scopes = scopes || ARRAY['studios:update']::text[]
WHERE 'voice-actors:update' = ANY (scopes)
  AND NOT trusted_issued
  AND NOT ('studios:update' = ANY (scopes));

-- Create a studio for an administrator's API token. One studio per name (ignoring case, accents,
-- hyphens and repeated spaces): a name that is already taken returns the matches instead of
-- writing. The write itself, its validation, audit row and replay by request id are
-- controlled_save_studio's, so API and website creations stay identical.
CREATE OR REPLACE FUNCTION public.api_create_studio(
  p_actor_id UUID, p_request_id UUID, p_updates JSONB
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
  v_duplicates JSONB;
  v_saved RECORD;
BEGIN
  SELECT users.raw_app_meta_data ->> 'role' INTO v_role FROM auth.users AS users
  WHERE users.id = p_actor_id;
  IF p_actor_id IS NULL OR v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can create a studio' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_updates IS NULL OR pg_catalog.jsonb_typeof(p_updates) <> 'object'
     OR pg_catalog.jsonb_typeof(p_updates -> 'name') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Studio fields are invalid' USING ERRCODE = '22023';
  END IF;
  v_name := pg_catalog.btrim(p_updates ->> 'name');
  IF pg_catalog.length(v_name) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Studio fields are invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.set_config('app.mutation_origin', 'api', TRUE);

  -- Serialize creations of the same name so two requests cannot both pass the check below.
  v_normalized := pg_catalog.regexp_replace(
    public.unaccent(pg_catalog.lower(pg_catalog.replace(v_name, '-', ' '))), '\s+', ' ', 'g');
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('studio-name:' || v_normalized, 0)
  );

  -- A retry with the same request id replays the original creation, never a duplicate refusal.
  IF EXISTS (
    SELECT 1 FROM public.audit_logs AS audit
    WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id
  ) THEN
    SELECT * INTO v_saved
    FROM public.controlled_save_studio(p_actor_id, NULL, NULL, p_request_id, p_updates);
    RETURN pg_catalog.jsonb_build_object(
      'created', FALSE, 'replayed', TRUE, 'studio_id', v_saved.studio_id,
      'duplicates', '[]'::JSONB
    );
  END IF;

  SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id', match.id, 'name', match.name, 'country', match.country,
           'city', match.city, 'website_url', match.website_url
         ) ORDER BY match.id)
  INTO v_duplicates
  FROM public.studios AS match
  WHERE pg_catalog.regexp_replace(
          public.unaccent(pg_catalog.lower(pg_catalog.replace(match.name, '-', ' '))),
          '\s+', ' ', 'g') = v_normalized;
  IF v_duplicates IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'created', FALSE, 'replayed', FALSE, 'studio_id', NULL, 'duplicates', v_duplicates
    );
  END IF;

  SELECT * INTO v_saved
  FROM public.controlled_save_studio(p_actor_id, NULL, NULL, p_request_id, p_updates);
  RETURN pg_catalog.jsonb_build_object(
    'created', NOT v_saved.replayed, 'replayed', v_saved.replayed,
    'studio_id', v_saved.studio_id, 'duplicates', '[]'::JSONB
  );
END;
$$;

REVOKE ALL ON FUNCTION public.api_create_studio(UUID, UUID, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_create_studio(UUID, UUID, JSONB) TO service_role;
