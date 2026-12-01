-- Credit for stored images: author, optional source page and licence, one row per stored
-- file. A row is keyed by the file's bucket and path, so the credit belongs to the file
-- itself: entities keep pointing at the path (voice_actors.profile_picture stays as it is),
-- swapping a picture needs no credit bookkeeping, and restoring an earlier picture from the
-- change history brings its credit back. Files uploaded before this migration have no row.

CREATE TABLE public.images (
  bucket TEXT NOT NULL,
  path TEXT NOT NULL,
  author TEXT NOT NULL,
  source_url TEXT,
  -- Keep in sync with PICTURE_LICENSES in packages/shared-logic/src/picture-credit.ts.
  license TEXT NOT NULL,
  uploaded_by UUID REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (bucket, path),
  CONSTRAINT images_bucket_check CHECK (bucket IN ('voice_actor_profile_pictures')),
  CONSTRAINT images_path_check CHECK (pg_catalog.length(path) BETWEEN 1 AND 1024),
  CONSTRAINT images_author_check CHECK (
    pg_catalog.length(pg_catalog.btrim(author)) BETWEEN 1 AND 200
  ),
  CONSTRAINT images_source_url_check CHECK (
    source_url IS NULL
    OR (pg_catalog.length(source_url) <= 2048 AND source_url ~* '^https?://[^\s]+$')
  ),
  CONSTRAINT images_license_check CHECK (
    license IN (
      'cc0-1.0', 'public-domain',
      'cc-by-2.0', 'cc-by-2.5', 'cc-by-3.0', 'cc-by-4.0',
      'cc-by-sa-2.0', 'cc-by-sa-2.5', 'cc-by-sa-3.0', 'cc-by-sa-4.0',
      'permission'
    )
  )
);

COMMENT ON TABLE public.images IS
  'Credit (author, source, licence) for a stored image file, keyed by storage bucket and path.';

-- Credits are public, like the pictures they describe; only the service role writes them.
-- The uploader stays private.
ALTER TABLE public.images ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.images FROM PUBLIC, anon, authenticated;
GRANT SELECT (bucket, path, author, source_url, license, created_at) ON TABLE public.images
  TO anon, authenticated;
GRANT ALL ON TABLE public.images TO service_role;
CREATE POLICY images_public_read ON public.images FOR SELECT TO anon, authenticated USING (TRUE);

-- The audited swap now also records the new file's credit. The new parameters default to
-- NULL, so a caller still on the old four-argument call keeps working during a rolling
-- deploy; that swap stores the picture without a credit.
DROP FUNCTION public.controlled_set_voice_actor_picture(UUID, BIGINT, TEXT, TEXT);

CREATE FUNCTION public.controlled_set_voice_actor_picture(
  p_actor_id UUID,
  p_voice_actor_id BIGINT,
  p_new_path TEXT,
  p_expected_previous TEXT DEFAULT NULL,
  p_author TEXT DEFAULT NULL,
  p_source_url TEXT DEFAULT NULL,
  p_license TEXT DEFAULT NULL
)
RETURNS TABLE(previous_picture TEXT, audit_log_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_metadata JSONB;
  v_can_replace BOOLEAN;
  v_before public.voice_actors%ROWTYPE;
  v_after public.voice_actors%ROWTYPE;
  v_audit_id UUID;
  v_author TEXT := NULLIF(pg_catalog.btrim(p_author), '');
  v_source_url TEXT := NULLIF(pg_catalog.btrim(p_source_url), '');
BEGIN
  IF p_actor_id IS NULL OR p_voice_actor_id IS NULL OR p_voice_actor_id <= 0
     OR p_new_path IS NULL
     OR p_new_path !~ ('^' || p_voice_actor_id::TEXT || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$') THEN
    RAISE EXCEPTION 'Voice actor picture fields are invalid' USING ERRCODE = '22023';
  END IF;
  -- A credit is an author with a licence; a source alone means nothing.
  IF (v_author IS NULL) <> (p_license IS NULL) OR (v_author IS NULL AND v_source_url IS NOT NULL) THEN
    RAISE EXCEPTION 'A picture credit needs both an author and a licence' USING ERRCODE = '23514';
  END IF;

  PERFORM private.assert_contributor(p_actor_id);
  SELECT users.raw_app_meta_data INTO v_metadata FROM auth.users AS users WHERE users.id = p_actor_id;
  v_can_replace := COALESCE(v_metadata ->> 'role' = 'admin', FALSE)
    OR COALESCE(v_metadata ->> 'trusted' = 'true', FALSE);

  SELECT actor.* INTO v_before
  FROM public.voice_actors AS actor
  WHERE actor.id = p_voice_actor_id
  FOR UPDATE OF actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Voice actor not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_before.profile_picture IS DISTINCT FROM p_expected_previous THEN
    RAISE EXCEPTION 'Profile picture changed during upload' USING ERRCODE = '40001';
  END IF;
  IF NOT v_can_replace AND COALESCE(v_before.profile_picture, '') <> '' THEN
    RAISE EXCEPTION 'Only trusted contributors and admins can replace a profile picture'
      USING ERRCODE = '42501';
  END IF;

  -- The path holds a fresh UUID, so the file has no credit yet; a clash is a real error.
  IF v_author IS NOT NULL THEN
    INSERT INTO public.images (bucket, path, author, source_url, license, uploaded_by)
    VALUES ('voice_actor_profile_pictures', p_new_path, v_author, v_source_url, p_license, p_actor_id);
  END IF;

  PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_actor_id::TEXT, TRUE);
  UPDATE public.voice_actors AS actor
  SET profile_picture = p_new_path
  WHERE actor.id = p_voice_actor_id
  RETURNING actor.* INTO v_after;

  INSERT INTO public.audit_logs (
    user_id, entity_type, entity_id, action,
    previous_value, new_value, points_awarded, created_at
  ) VALUES (
    p_actor_id, 'voice_actor', p_voice_actor_id::TEXT, 'update',
    pg_catalog.to_jsonb(v_before), pg_catalog.to_jsonb(v_after), 0, clock_timestamp()
  )
  RETURNING id INTO v_audit_id;

  RETURN QUERY SELECT v_before.profile_picture, v_audit_id;
END;
$$;

REVOKE ALL ON FUNCTION public.controlled_set_voice_actor_picture(UUID, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.controlled_set_voice_actor_picture(UUID, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT)
  TO service_role;

-- Sets or corrects the credit of a voice actor's current picture without uploading it
-- again. The same rule as for pictures applies: anyone confirmed and unblocked may add a
-- missing credit; changing an existing one needs an admin or a trusted account. Only a
-- stored file can be credited (not an external URL), and the picture must still be the one
-- the caller saw. Each change leaves an audit row holding the credit before and after.
CREATE FUNCTION public.controlled_set_voice_actor_picture_credit(
  p_actor_id UUID,
  p_voice_actor_id BIGINT,
  p_expected_picture TEXT,
  p_author TEXT,
  p_source_url TEXT,
  p_license TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_metadata JSONB;
  v_can_replace BOOLEAN;
  v_picture TEXT;
  v_before public.images%ROWTYPE;
  v_after public.images%ROWTYPE;
  v_audit_id UUID;
  v_author TEXT := NULLIF(pg_catalog.btrim(p_author), '');
  v_source_url TEXT := NULLIF(pg_catalog.btrim(p_source_url), '');
BEGIN
  IF p_actor_id IS NULL OR p_voice_actor_id IS NULL OR p_voice_actor_id <= 0
     OR v_author IS NULL OR p_license IS NULL THEN
    RAISE EXCEPTION 'A picture credit needs both an author and a licence' USING ERRCODE = '23514';
  END IF;

  PERFORM private.assert_contributor(p_actor_id);
  SELECT users.raw_app_meta_data INTO v_metadata FROM auth.users AS users WHERE users.id = p_actor_id;
  v_can_replace := COALESCE(v_metadata ->> 'role' = 'admin', FALSE)
    OR COALESCE(v_metadata ->> 'trusted' = 'true', FALSE);

  SELECT actor.profile_picture INTO v_picture
  FROM public.voice_actors AS actor
  WHERE actor.id = p_voice_actor_id
  FOR UPDATE OF actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Voice actor not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_picture IS DISTINCT FROM p_expected_picture THEN
    RAISE EXCEPTION 'Profile picture changed while editing its credit' USING ERRCODE = '40001';
  END IF;
  IF COALESCE(v_picture, '') = '' OR v_picture ~* '^[a-z][a-z0-9+.-]*:' THEN
    RAISE EXCEPTION 'Only a stored picture can be credited' USING ERRCODE = '22023';
  END IF;

  SELECT image.* INTO v_before
  FROM public.images AS image
  WHERE image.bucket = 'voice_actor_profile_pictures' AND image.path = v_picture
  FOR UPDATE OF image;
  IF FOUND AND NOT v_can_replace THEN
    RAISE EXCEPTION 'Only trusted contributors and admins can change a picture credit'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.images AS image (bucket, path, author, source_url, license, uploaded_by)
  VALUES ('voice_actor_profile_pictures', v_picture, v_author, v_source_url, p_license, p_actor_id)
  ON CONFLICT (bucket, path) DO UPDATE
    SET author = EXCLUDED.author, source_url = EXCLUDED.source_url, license = EXCLUDED.license
  RETURNING image.* INTO v_after;

  INSERT INTO public.audit_logs (
    user_id, entity_type, entity_id, action,
    previous_value, new_value, points_awarded, created_at
  ) VALUES (
    p_actor_id, 'voice_actor', p_voice_actor_id::TEXT, 'update',
    pg_catalog.jsonb_build_object('picture_credit', CASE WHEN v_before.path IS NULL THEN NULL ELSE
      pg_catalog.jsonb_build_object('path', v_before.path, 'author', v_before.author,
        'source_url', v_before.source_url, 'license', v_before.license) END),
    pg_catalog.jsonb_build_object('picture_credit', pg_catalog.jsonb_build_object(
      'path', v_after.path, 'author', v_after.author,
      'source_url', v_after.source_url, 'license', v_after.license)),
    0, clock_timestamp()
  )
  RETURNING id INTO v_audit_id;

  RETURN v_audit_id;
END;
$$;

REVOKE ALL ON FUNCTION public.controlled_set_voice_actor_picture_credit(UUID, BIGINT, TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.controlled_set_voice_actor_picture_credit(UUID, BIGINT, TEXT, TEXT, TEXT, TEXT)
  TO service_role;
