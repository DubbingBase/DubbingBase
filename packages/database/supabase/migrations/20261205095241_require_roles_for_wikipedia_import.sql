-- Automated roles have no human author until an editor changes them.
ALTER TABLE public.movie_characters ALTER COLUMN created_by DROP NOT NULL, ALTER COLUMN updated_by DROP NOT NULL;
ALTER TABLE public.show_characters ALTER COLUMN created_by DROP NOT NULL, ALTER COLUMN updated_by DROP NOT NULL;
ALTER TABLE public.game_characters ALTER COLUMN created_by DROP NOT NULL, ALTER COLUMN updated_by DROP NOT NULL;

-- A review decision belongs to the source credit. Provider metadata can
-- change even when Wikipedia still serves the same revision.
CREATE FUNCTION private.wikipedia_credit_source_hash(p_credit jsonb)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT md5(jsonb_build_array(
    lower(btrim(p_credit->>'firstname')),
    lower(btrim(p_credit->>'lastname')),
    lower(btrim(p_credit->>'original_actor')),
    lower(btrim(p_credit->>'source_character_name'))
  )::text);
$$;

CREATE TABLE public.wikipedia_credit_review (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  content_type text NOT NULL CHECK (content_type IN ('movie', 'tv', 'video_game')),
  content_id bigint NOT NULL CHECK (content_id > 0),
  language text NOT NULL CHECK (public.is_valid_dubbing_language(language)),
  wikipedia_language text NOT NULL,
  page_id bigint NOT NULL CHECK (page_id > 0),
  revision_id bigint NOT NULL CHECK (revision_id > 0),
  evidence jsonb NOT NULL,
  evidence_hash text GENERATED ALWAYS AS (private.wikipedia_credit_source_hash(evidence)) STORED,
  reason text NOT NULL CHECK (reason IN ('cast_match', 'existing_role', 'existing_credit', 'voice_actor')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES auth.users(id),
  resolution text CHECK (resolution IN ('published', 'dismissed')),
  work_id bigint REFERENCES public.work(id) ON DELETE SET NULL,
  CHECK ((resolved_at IS NULL AND resolved_by IS NULL AND resolution IS NULL AND work_id IS NULL)
    OR (resolved_at IS NOT NULL AND resolved_by IS NOT NULL AND resolution IS NOT NULL)),
  UNIQUE (content_type, content_id, language, wikipedia_language, page_id, revision_id, evidence_hash)
);

ALTER TABLE public.wikipedia_credit_review ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wikipedia_credit_review FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.wikipedia_credit_review TO service_role;

CREATE FUNCTION public.apply_wikipedia_credits(
  p_content_id bigint,
  p_content_type text,
  p_language text,
  p_wikipedia_language text,
  p_page_id bigint,
  p_revision_id bigint,
  p_credits jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_media_id bigint;
  v_project_id bigint;
  v_credit jsonb;
  v_name text;
  v_reference text;
  v_actor_id bigint;
  v_voice_actor_id bigint;
  v_role_id uuid;
  v_role_ids uuid[];
  v_work_ids bigint[];
  v_role_count integer;
  v_reason text;
  v_firstname text;
  v_lastname text;
  v_inserted_actors integer := 0;
  v_added integer := 0;
  v_overlapped integer := 0;
  v_pending integer := 0;
BEGIN
  IF p_content_id IS NULL OR p_content_id <= 0
    OR p_content_type IS NULL OR p_content_type NOT IN ('movie', 'tv', 'video_game')
    OR p_language IS NULL OR NOT public.is_valid_dubbing_language(p_language)
    OR p_wikipedia_language IS NULL OR p_wikipedia_language !~ '^[a-z][a-z0-9-]{0,31}$'
    OR p_page_id IS NULL OR p_page_id <= 0 OR p_revision_id IS NULL OR p_revision_id <= 0
    OR jsonb_typeof(p_credits) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_credits) > 1000 THEN
    RAISE EXCEPTION 'Invalid Wikipedia import batch' USING ERRCODE = '22023';
  END IF;

  -- Keep pending-only titles out of the public catalogue and serialize imports
  -- across all languages, including imports that have yet to create a media row.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'wikipedia-credit:' || p_content_type || ':' || p_content_id::text, 0));
  v_media_id := private.find_media_id(p_content_type, p_content_id);
  SELECT id INTO v_project_id FROM public.dubbing_projects
  WHERE media_id = v_media_id AND language = p_language
  FOR UPDATE;

  -- Share the voice-actor lookup locks with the legacy importer during rolling deployment.
  PERFORM pg_advisory_xact_lock(hashtextextended(names.key, 0))
  FROM (
    SELECT DISTINCT lower(btrim(item->>'firstname')) || E'\x1f' || lower(btrim(item->>'lastname')) AS key
    FROM jsonb_array_elements(p_credits) AS entry(item)
    ORDER BY key
  ) AS names;

  FOR v_credit IN SELECT DISTINCT item FROM jsonb_array_elements(p_credits) AS entry(item)
  LOOP
    v_firstname := NULLIF(btrim(v_credit->>'firstname'), '');
    v_lastname := NULLIF(btrim(v_credit->>'lastname'), '');
    v_name := NULLIF(btrim(v_credit->>'role_name'), '');
    v_reference := NULLIF(btrim(v_credit->>'role_reference'), '');
    v_actor_id := (v_credit->>'actor_id')::bigint;
    IF jsonb_typeof(v_credit) IS DISTINCT FROM 'object'
      OR v_firstname IS NULL OR v_lastname IS NULL
      OR length(v_firstname) > 300 OR length(v_lastname) > 300
      OR octet_length(v_credit::text) > 10000
      OR (v_actor_id IS NOT NULL AND v_actor_id <= 0)
      OR ((v_name IS NULL) <> (v_reference IS NULL))
      OR (v_name IS NOT NULL AND (length(v_name) > 300 OR length(v_reference) > 150))
      OR (v_reference IS NOT NULL AND p_content_type IN ('movie', 'video_game')
        AND v_reference !~ '^[1-9][0-9]{0,17}$')
      OR (v_reference IS NOT NULL AND p_content_type <> 'video_game' AND v_actor_id IS NULL) THEN
      RAISE EXCEPTION 'Invalid Wikipedia credit' USING ERRCODE = '22023';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.wikipedia_credit_review AS review
      WHERE review.content_type = p_content_type AND review.content_id = p_content_id
        AND review.language = p_language
        AND review.wikipedia_language = p_wikipedia_language AND review.page_id = p_page_id
        AND review.revision_id = p_revision_id AND review.evidence_hash = private.wikipedia_credit_source_hash(v_credit)
        AND review.resolved_at IS NOT NULL
    ) THEN
      CONTINUE;
    END IF;

    v_reason := NULL;
    v_role_id := NULL;
    IF v_reference IS NULL THEN
      v_reason := 'cast_match';
    ELSE
      -- A manually registered role of the same name without a provider reference needs review.
      -- IGDB references may be shared by multiple variants of one character.
      CASE p_content_type
        WHEN 'movie' THEN
          SELECT array_agg(role.id), count(*) FILTER (WHERE role.tmdb_cast_id = v_reference::bigint)
          INTO v_role_ids, v_role_count
          FROM public.movie_characters AS role
          WHERE role.media_id = v_media_id
            AND (role.tmdb_cast_id = v_reference::bigint
              OR (role.tmdb_cast_id IS NULL AND lower(btrim(role.name)) = lower(v_name)));
        WHEN 'tv' THEN
          SELECT array_agg(role.id), count(*) FILTER (WHERE role.tmdb_credit_id = v_reference)
          INTO v_role_ids, v_role_count
          FROM public.show_characters AS role
          WHERE role.media_id = v_media_id
            AND (role.tmdb_credit_id = v_reference
              OR (role.tmdb_credit_id IS NULL AND lower(btrim(role.name)) = lower(v_name)));
        ELSE
          SELECT array_agg(role.id), count(*) FILTER (WHERE role.igdb_character_id = v_reference::bigint)
          INTO v_role_ids, v_role_count
          FROM public.game_characters AS role
          WHERE role.media_id = v_media_id
            AND (role.igdb_character_id = v_reference::bigint
              OR (role.igdb_character_id IS NULL AND lower(btrim(role.name)) = lower(v_name)));
      END CASE;
      IF v_role_count = 1 AND cardinality(v_role_ids) = 1 THEN
        v_role_id := v_role_ids[1];
      ELSIF v_role_ids IS NOT NULL THEN
        v_reason := 'existing_role';
      END IF;
    END IF;

    IF v_reason IS NULL THEN
      SELECT array_agg(actor.id ORDER BY actor.id) INTO v_work_ids
      FROM public.voice_actors AS actor
      WHERE lower(actor.firstname) = lower(v_firstname)
        AND lower(actor.lastname) = lower(v_lastname);
      IF cardinality(v_work_ids) > 1 THEN
        v_reason := 'voice_actor';
      ELSE
        v_voice_actor_id := v_work_ids[1];
      END IF;
    END IF;

    IF v_reason IS NULL AND v_voice_actor_id IS NOT NULL THEN
      -- An existing linked credit wins, including games with a legacy cast id.
      IF v_role_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.work AS work
        JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
        WHERE project.media_id = v_media_id AND project.language = p_language
          AND work.voice_actor_id = v_voice_actor_id
          AND v_role_id IN (work.movie_character_id, work.show_character_id, work.game_character_id)
      ) THEN
        v_overlapped := v_overlapped + 1;
        CONTINUE;
      END IF;

      -- Leave legacy credits for review if adding this role could create a second assignment.
      IF EXISTS (
        SELECT 1 FROM public.work AS work
        JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
        WHERE project.media_id = v_media_id AND project.language = p_language
          AND work.voice_actor_id = v_voice_actor_id
          AND num_nonnulls(work.movie_character_id, work.show_character_id, work.game_character_id) = 0
          AND (
            (p_content_type <> 'video_game' AND work.actor_id = v_actor_id)
            OR (p_content_type = 'video_game' AND (
              work.actor_id = v_reference::bigint
              OR work.actor_id::text = v_credit->>'legacy_actor_id'
              OR (work.actor_id >= 8000000000
                AND lower(btrim(work.performance)) = lower(v_name))
            ))
            OR lower(btrim(work.character_name)) = lower(v_name)
          )
      ) THEN
        v_reason := 'existing_credit';
      END IF;
    END IF;

    IF v_reason IS NOT NULL THEN
      INSERT INTO public.wikipedia_credit_review (
        content_type, content_id, language, wikipedia_language, page_id, revision_id, evidence, reason
      ) VALUES (
        p_content_type, p_content_id, p_language, p_wikipedia_language, p_page_id, p_revision_id, v_credit, v_reason
      ) ON CONFLICT DO NOTHING;
      v_pending := v_pending + 1;
      CONTINUE;
    END IF;

    IF v_media_id IS NULL THEN
      v_media_id := private.resolve_media(p_content_type, p_content_id);
    END IF;
    IF v_project_id IS NULL THEN
      INSERT INTO public.dubbing_projects (media_id, language)
      VALUES (v_media_id, p_language)
      ON CONFLICT (media_id, language) DO NOTHING;
      SELECT id INTO STRICT v_project_id FROM public.dubbing_projects
      WHERE media_id = v_media_id AND language = p_language
      FOR UPDATE;
    END IF;

    IF v_role_id IS NULL THEN
      CASE p_content_type
        WHEN 'movie' THEN
          INSERT INTO public.movie_characters (media_id, name, tmdb_cast_id)
          VALUES (v_media_id, v_name, v_reference::bigint)
          ON CONFLICT (media_id, tmdb_cast_id) WHERE tmdb_cast_id IS NOT NULL DO NOTHING
          RETURNING id INTO v_role_id;
          IF v_role_id IS NULL THEN
            SELECT id INTO STRICT v_role_id FROM public.movie_characters
            WHERE media_id = v_media_id AND tmdb_cast_id = v_reference::bigint;
          END IF;
        WHEN 'tv' THEN
          INSERT INTO public.show_characters (media_id, name, tmdb_credit_id)
          VALUES (v_media_id, v_name, v_reference)
          ON CONFLICT (media_id, tmdb_credit_id) WHERE tmdb_credit_id IS NOT NULL DO NOTHING
          RETURNING id INTO v_role_id;
          IF v_role_id IS NULL THEN
            SELECT id INTO STRICT v_role_id FROM public.show_characters
            WHERE media_id = v_media_id AND tmdb_credit_id = v_reference;
          END IF;
        ELSE
          INSERT INTO public.game_characters (media_id, name, igdb_character_id)
          VALUES (v_media_id, v_name, v_reference::bigint)
          RETURNING id INTO v_role_id;
      END CASE;
    END IF;

    IF v_voice_actor_id IS NULL THEN
      INSERT INTO public.voice_actors (firstname, lastname)
      VALUES (v_firstname, v_lastname)
      ON CONFLICT (firstname, lastname) DO NOTHING
      RETURNING id INTO v_voice_actor_id;
      IF v_voice_actor_id IS NULL THEN
        SELECT id INTO STRICT v_voice_actor_id FROM public.voice_actors
        WHERE firstname = v_firstname AND lastname = v_lastname;
      ELSE
        v_inserted_actors := v_inserted_actors + 1;
      END IF;
    END IF;

    INSERT INTO public.work (
      dubbing_project_id, voice_actor_id, actor_id, character_name, performance,
      movie_character_id, show_character_id, game_character_id
    ) VALUES (
      v_project_id, v_voice_actor_id, v_actor_id, v_name, 'dialogues',
      CASE WHEN p_content_type = 'movie' THEN v_role_id END,
      CASE WHEN p_content_type = 'tv' THEN v_role_id END,
      CASE WHEN p_content_type = 'video_game' THEN v_role_id END
    );
    v_added := v_added + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'new_voice_actors', v_inserted_actors, 'credits_added', v_added,
    'credits_overlapped', v_overlapped, 'credits_pending', v_pending
  );
END;
$$;

REVOKE ALL ON FUNCTION public.apply_wikipedia_credits(bigint, text, text, text, bigint, bigint, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_wikipedia_credits(bigint, text, text, text, bigint, bigint, jsonb)
  TO service_role;

-- In-flight callers from the previous website may still omit role IDs. Serialize
-- them with the new importer and avoid recreating work already linked to a role.
ALTER FUNCTION public.apply_extracted_credits(bigint, text, text, jsonb) SET SCHEMA private;
REVOKE ALL ON FUNCTION private.apply_extracted_credits(bigint, text, text, jsonb) FROM service_role;

CREATE FUNCTION public.apply_extracted_credits(
  p_content_id bigint,
  p_content_type text,
  p_dubbing_language text,
  p_credits jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_media_id bigint;
  v_credits jsonb;
  v_skipped integer;
  v_result jsonb;
BEGIN
  IF p_content_id IS NULL OR p_content_id <= 0
    OR p_content_type IS NULL OR p_content_type NOT IN ('movie', 'tv', 'video_game')
    OR p_dubbing_language IS NULL OR NOT public.is_valid_dubbing_language(p_dubbing_language)
    OR jsonb_typeof(p_credits) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_credits) > 1000 THEN
    RETURN private.apply_extracted_credits(p_content_id, p_content_type, p_dubbing_language, p_credits);
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_credits) AS entry(item)
    WHERE jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR NULLIF(btrim(item->>'firstname'), '') IS NULL
      OR NULLIF(btrim(item->>'lastname'), '') IS NULL
      OR COALESCE(item->>'actor_id', '') !~ '^[0-9]+$'
      OR (item->>'actor_id')::numeric <= 0
  ) THEN
    RETURN private.apply_extracted_credits(p_content_id, p_content_type, p_dubbing_language, p_credits);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    'wikipedia-credit:' || p_content_type || ':' || p_content_id::text, 0));
  v_media_id := private.find_media_id(p_content_type, p_content_id);
  SELECT COALESCE(jsonb_agg(entry.item ORDER BY entry.ordinal), '[]'::jsonb) INTO v_credits
  FROM jsonb_array_elements(p_credits) WITH ORDINALITY AS entry(item, ordinal)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.work AS work
    JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
    JOIN public.voice_actors AS actor ON actor.id = work.voice_actor_id
    LEFT JOIN public.game_characters AS role ON role.id = work.game_character_id
    WHERE project.media_id = v_media_id AND project.language = p_dubbing_language
      AND lower(actor.firstname) = lower(btrim(entry.item->>'firstname'))
      AND lower(actor.lastname) = lower(btrim(entry.item->>'lastname'))
      AND (
        (num_nonnulls(work.movie_character_id, work.show_character_id) = 1
          AND work.actor_id::text = entry.item->>'actor_id')
        OR (work.game_character_id IS NOT NULL AND (
          role.igdb_character_id::text = entry.item->>'actor_id'
          OR lower(btrim(role.name)) = lower(btrim(entry.item->>'performance'))
        ))
      )
  );
  v_skipped := jsonb_array_length(p_credits) - jsonb_array_length(v_credits);
  IF v_skipped > 0 AND jsonb_array_length(v_credits) = 0 THEN
    RETURN jsonb_build_object('new_voice_actors', 0, 'credits_added', 0,
      'credits_overlapped', v_skipped, 'credits_mismatched', 0);
  END IF;
  v_result := private.apply_extracted_credits(p_content_id, p_content_type, p_dubbing_language, v_credits);
  RETURN v_result || jsonb_build_object('credits_overlapped',
    (v_result->>'credits_overlapped')::integer + v_skipped);
END;
$$;

REVOKE ALL ON FUNCTION public.apply_extracted_credits(bigint, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_extracted_credits(bigint, text, text, jsonb)
  TO service_role;
