-- Studio logos stored by the public API. `studios.logo_url` already accepts a path inside the
-- public `studio_logos` bucket (the website resolves relative values there), so a logo upload
-- stores the file under a fresh path and points `logo_url` at it, exactly as voice actor pictures
-- do. Its credit (author, optional source, licence) lives in `public.images`, keyed by bucket and
-- path, so restoring an earlier logo from the change history restores its credit.
ALTER TABLE public.images DROP CONSTRAINT images_bucket_check;
ALTER TABLE public.images ADD CONSTRAINT images_bucket_check CHECK (
  bucket IN ('voice_actor_profile_pictures', 'studio_logos')
);

-- Replaces a studio's logo with a stored file and records its credit, in one audited step.
-- A first logo may be added by any confirmed, unblocked contributor; replacing an existing one
-- needs an administrator, an editor or a trusted account. The credit is required.
CREATE FUNCTION public.controlled_set_studio_logo(
  p_actor_id UUID,
  p_studio_id BIGINT,
  p_new_path TEXT,
  p_expected_previous TEXT DEFAULT NULL,
  p_author TEXT DEFAULT NULL,
  p_source_url TEXT DEFAULT NULL,
  p_license TEXT DEFAULT NULL
)
RETURNS TABLE(previous_logo TEXT, audit_log_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_metadata JSONB;
  v_can_replace BOOLEAN;
  v_before public.studios%ROWTYPE;
  v_after public.studios%ROWTYPE;
  v_prior_skip_audit TEXT;
  v_audit_id UUID;
  v_author TEXT := NULLIF(pg_catalog.btrim(p_author), '');
  v_source_url TEXT := NULLIF(pg_catalog.btrim(p_source_url), '');
BEGIN
  IF p_actor_id IS NULL OR p_studio_id IS NULL OR p_studio_id <= 0
     OR p_new_path IS NULL
     OR p_new_path !~ ('^' || p_studio_id::TEXT || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$') THEN
    RAISE EXCEPTION 'Studio logo fields are invalid' USING ERRCODE = '22023';
  END IF;
  IF v_author IS NULL OR p_license IS NULL THEN
    RAISE EXCEPTION 'A logo credit needs both an author and a licence' USING ERRCODE = '23514';
  END IF;

  PERFORM private.assert_contributor(p_actor_id);
  SELECT users.raw_app_meta_data INTO v_metadata FROM auth.users AS users WHERE users.id = p_actor_id;
  v_can_replace := COALESCE(v_metadata ->> 'role' IN ('admin', 'editor'), FALSE)
    OR COALESCE(v_metadata ->> 'trusted' = 'true', FALSE);

  SELECT studio.* INTO v_before
  FROM public.studios AS studio
  WHERE studio.id = p_studio_id
  FOR UPDATE OF studio;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Studio not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_before.logo_url IS DISTINCT FROM p_expected_previous THEN
    RAISE EXCEPTION 'Studio logo changed during upload' USING ERRCODE = '40001';
  END IF;
  IF NOT v_can_replace AND COALESCE(v_before.logo_url, '') <> '' THEN
    RAISE EXCEPTION 'Only trusted contributors, editors and admins can replace a studio logo'
      USING ERRCODE = '42501';
  END IF;

  -- The path holds a fresh UUID, so the file has no credit yet; a clash is a real error.
  INSERT INTO public.images (bucket, path, author, source_url, license, uploaded_by)
  VALUES ('studio_logos', p_new_path, v_author, v_source_url, p_license, p_actor_id);

  v_prior_skip_audit := pg_catalog.current_setting('app.skip_studio_audit', TRUE);
  PERFORM pg_catalog.set_config('app.skip_studio_audit', 'true', TRUE);
  UPDATE public.studios AS studio
  SET logo_url = p_new_path, updated_at = pg_catalog.clock_timestamp()
  WHERE studio.id = p_studio_id
  RETURNING studio.* INTO v_after;
  PERFORM pg_catalog.set_config('app.skip_studio_audit', COALESCE(v_prior_skip_audit, 'false'), TRUE);

  INSERT INTO public.audit_logs (
    user_id, entity_type, entity_id, action, previous_value, new_value, changed_fields, metadata
  ) VALUES (
    p_actor_id, 'studio', p_studio_id::TEXT, 'update',
    pg_catalog.jsonb_build_object('logo_url', v_before.logo_url),
    pg_catalog.jsonb_build_object('logo_url', v_after.logo_url),
    ARRAY['logo_url']::TEXT[],
    pg_catalog.jsonb_build_object('source', 'controlled_set_studio_logo', 'operation', 'update')
  )
  RETURNING id INTO v_audit_id;

  RETURN QUERY SELECT v_before.logo_url, v_audit_id;
END;
$$;

REVOKE ALL ON FUNCTION public.controlled_set_studio_logo(UUID, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.controlled_set_studio_logo(UUID, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT)
  TO service_role;
