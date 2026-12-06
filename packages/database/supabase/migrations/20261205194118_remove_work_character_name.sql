-- Replace the scalar work name with the title-scoped label reference. The
-- old API field and JSON input keys remain available as compatibility fields.
-- Forward recovery after the drop can rebuild the column from the saved labels
-- and redeploy the previous writer definitions. The label records are retained.
BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.work AS work
    WHERE work.character_name IS DISTINCT FROM public.saved_credit_character_name(work)
  ) THEN
    RAISE EXCEPTION 'Cannot remove character_name until every legacy label has been preserved';
  END IF;
END;
$$;

DROP TRIGGER sync_legacy_work_character_label ON public.work;
DROP FUNCTION private.sync_legacy_work_character_label();
DROP TRIGGER prevent_duplicate_work_assignment_trigger ON public.work;
ALTER TABLE public.work DROP COLUMN character_name;

-- PostgREST resolves explicitly selected character_name as this computed field
-- after the physical column is removed. Prefer a credit-specific saved name.
CREATE FUNCTION public.character_name(credit public.work)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(
    public.saved_credit_character_name(credit),
    (SELECT name FROM public.movie_characters WHERE id = credit.movie_character_id),
    (SELECT name FROM public.show_characters WHERE id = credit.show_character_id),
    (SELECT name FROM public.game_characters WHERE id = credit.game_character_id)
  );
$$;

REVOKE ALL ON FUNCTION public.character_name(public.work) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.character_name(public.work) TO anon, authenticated, service_role;

-- Preserve the audit and RPC object shape. The label's database ID is internal.
CREATE FUNCTION public.work_credit_json(credit public.work)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT (to_jsonb(credit) - 'character_label_id')
    || jsonb_build_object('character_name', public.saved_credit_character_name(credit));
$$;

REVOKE ALL ON FUNCTION public.work_credit_json(public.work) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.work_credit_json(public.work) TO service_role;

CREATE OR REPLACE FUNCTION private.apply_extracted_credits(p_content_id bigint, p_content_type text, p_dubbing_language text, p_credits jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_project_id bigint;
  v_media_id bigint;
  v_inserted_actors integer := 0;
  v_inserted_works integer := 0;
  v_overlapped_works integer := 0;
  v_mismatched_works integer := 0;
BEGIN
  IF p_content_id IS NULL OR p_content_id <= 0
    OR p_content_type IS NULL OR p_content_type NOT IN ('movie', 'tv', 'video_game')
    OR p_dubbing_language IS NULL
    OR NOT public.is_valid_dubbing_language(p_dubbing_language) THEN
    RAISE EXCEPTION 'Invalid extracted credit batch' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_credits) IS DISTINCT FROM 'array' OR jsonb_array_length(p_credits) > 1000 THEN
    RAISE EXCEPTION 'Extracted credits must be a JSON array of at most 1000 items' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_credits) AS item(value)
    WHERE jsonb_typeof(item.value) IS DISTINCT FROM 'object'
      OR NULLIF(btrim(item.value->>'firstname'), '') IS NULL
      OR NULLIF(btrim(item.value->>'lastname'), '') IS NULL
      OR COALESCE(item.value->>'actor_id', '') !~ '^[0-9]+$'
      OR (item.value->>'actor_id')::numeric <= 0
  ) THEN
    RAISE EXCEPTION 'Malformed extracted credit' USING ERRCODE = '22023';
  END IF;

  v_media_id := private.resolve_media(p_content_type, p_content_id);
  INSERT INTO public.dubbing_projects(media_id, language)
  VALUES (v_media_id, p_dubbing_language)
  ON CONFLICT (media_id, language) DO NOTHING;
  SELECT project.id INTO STRICT v_project_id
  FROM public.dubbing_projects AS project
  WHERE project.media_id = v_media_id
    AND project.language = p_dubbing_language
  FOR UPDATE;

  PERFORM pg_advisory_xact_lock(hashtextextended(names.normalized_name, 0))
  FROM (
    SELECT DISTINCT lower(btrim(item.value->>'firstname')) || E'\x1f' ||
      lower(btrim(item.value->>'lastname')) AS normalized_name
    FROM jsonb_array_elements(p_credits) WITH ORDINALITY AS item(value, ordinal)
    ORDER BY normalized_name
  ) AS names;

  WITH names AS (
    SELECT DISTINCT ON (lower(btrim(item.value->>'firstname')),
                        lower(btrim(item.value->>'lastname')))
      btrim(item.value->>'firstname') AS firstname,
      btrim(item.value->>'lastname') AS lastname
    FROM jsonb_array_elements(p_credits) WITH ORDINALITY AS item(value, ordinal)
    ORDER BY lower(btrim(item.value->>'firstname')),
             lower(btrim(item.value->>'lastname')),
             btrim(item.value->>'firstname'), btrim(item.value->>'lastname')
  )
  INSERT INTO public.voice_actors(firstname, lastname)
  SELECT names.firstname, names.lastname FROM names
  WHERE NOT EXISTS (
    SELECT 1 FROM public.voice_actors AS actor
    WHERE lower(actor.firstname) = lower(names.firstname)
      AND lower(actor.lastname) = lower(names.lastname)
  )
  ON CONFLICT (firstname, lastname) DO NOTHING;
  GET DIAGNOSTICS v_inserted_actors = ROW_COUNT;

  WITH raw_credits AS (
    SELECT
      btrim(item.value->>'firstname') AS firstname,
      btrim(item.value->>'lastname') AS lastname,
      (item.value->>'actor_id')::bigint AS actor_id,
      NULLIF(item.value->>'character_name', '') AS character_name,
      NULLIF(item.value->>'performance', '') AS incoming_performance,
      COALESCE(NULLIF(item.value->>'performance', ''), 'dialogues') AS performance,
      item.ordinal,
      public.work_role_identity_key(NULL::bigint,
        NULLIF(item.value->>'character_name', '')) AS role_key
    FROM jsonb_array_elements(p_credits) WITH ORDINALITY AS item(value, ordinal)
  ), credits AS (
    SELECT DISTINCT ON (
      lower(firstname), lower(lastname), actor_id,
      COALESCE(role_key, 'ambiguous:' || ordinal::text)
    ) *
    FROM raw_credits
    ORDER BY lower(firstname), lower(lastname), actor_id,
      COALESCE(role_key, 'ambiguous:' || ordinal::text), ordinal DESC
  ), actor_resolved AS (
    SELECT credits.*, actor.id AS voice_actor_id,
      row_number() OVER (
        PARTITION BY actor.id, credits.actor_id, credits.role_key
        ORDER BY credits.ordinal
      ) AS match_ordinal
    FROM credits
    JOIN LATERAL (
      SELECT candidate.id FROM public.voice_actors AS candidate
      WHERE lower(candidate.firstname) = lower(credits.firstname)
        AND lower(candidate.lastname) = lower(credits.lastname)
      ORDER BY (candidate.firstname = credits.firstname AND candidate.lastname = credits.lastname) DESC,
        candidate.id
      LIMIT 1
    ) AS actor ON true
  ), resolved AS (
    SELECT credits.*, existing.id AS existing_work_id
    FROM actor_resolved AS credits
    LEFT JOIN LATERAL (
      SELECT candidate.id FROM public.work AS candidate
      WHERE candidate.dubbing_project_id = v_project_id
        AND candidate.game_character_id IS NULL
        AND candidate.voice_actor_id = credits.voice_actor_id
        AND candidate.actor_id = credits.actor_id
        AND public.work_role_identity_key(NULL::bigint, public.saved_credit_character_name(candidate))
          IS NOT DISTINCT FROM credits.role_key
      ORDER BY candidate.id
      OFFSET (credits.match_ordinal - 1)
      LIMIT 1
    ) AS existing ON true
  ), inserted AS (
    INSERT INTO public.work(
      dubbing_project_id, voice_actor_id, actor_id, character_label_id, performance
    )
    SELECT v_project_id, resolved.voice_actor_id, resolved.actor_id,
      private.resolve_work_character_label(v_project_id, resolved.character_name), resolved.performance
    FROM resolved
    WHERE resolved.existing_work_id IS NULL
    ORDER BY resolved.actor_id, resolved.voice_actor_id, resolved.role_key, resolved.match_ordinal
    ON CONFLICT DO NOTHING
    RETURNING id
  )
  SELECT count(*) FILTER (WHERE resolved.existing_work_id IS NOT NULL),
    count(*) FILTER (
      WHERE existing.id IS NOT NULL
        AND (
          (resolved.incoming_performance IS NOT NULL AND existing.performance IS DISTINCT FROM resolved.incoming_performance)
          OR (resolved.character_name IS NOT NULL AND lower(btrim(public.saved_credit_character_name(existing))) IS DISTINCT FROM lower(btrim(resolved.character_name)))
        )
    ),
    (SELECT count(*) FROM inserted)
  INTO v_overlapped_works, v_mismatched_works, v_inserted_works
  FROM resolved
  LEFT JOIN public.work AS existing ON existing.id = resolved.existing_work_id;

  RETURN jsonb_build_object('new_voice_actors', v_inserted_actors,
    'credits_added', v_inserted_works,
    'credits_overlapped', v_overlapped_works,
    'credits_mismatched', v_mismatched_works);
END;
$function$;

CREATE OR REPLACE FUNCTION private.voice_actor_merge_credits(p_keep_id bigint, p_other_ids bigint[])
 RETURNS TABLE(id bigint, keeper_id bigint, metadata_conflict boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  WITH credits AS (
    SELECT work.*, public.saved_credit_character_name(work) AS character_name, public.work_credit_role_key(
      game_character_id, movie_character_id, show_character_id, public.saved_credit_character_name(work)
    ) AS role_key
    FROM public.work
    WHERE voice_actor_id = p_keep_id OR voice_actor_id = ANY(p_other_ids)
  ), groups AS (
    SELECT credits.*,
      first_value(credits.id) OVER roles AS keeper_id,
      bool_or(voice_actor_id = ANY(p_other_ids)) OVER roles AS includes_donor
    FROM credits
    WHERE role_key IS NOT NULL
    WINDOW roles AS (
      PARTITION BY dubbing_project_id, actor_id, role_key
      ORDER BY (voice_actor_id = p_keep_id) DESC, id
      ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
    )
  )
  SELECT member.id, member.keeper_id,
    ROW(member.performance, member.reviewed_status, member.status, member.note)
      IS DISTINCT FROM ROW(keeper.performance, keeper.reviewed_status, keeper.status, keeper.note)
      OR (
        COALESCE(member.game_character_id, member.movie_character_id, member.show_character_id) IS NOT NULL
        AND member.character_name IS DISTINCT FROM keeper.character_name
      )
  FROM groups AS member
  JOIN credits AS keeper ON keeper.id = member.keeper_id
  WHERE member.includes_donor AND member.id <> member.keeper_id;
$function$;

CREATE OR REPLACE FUNCTION public.api_mutate_credits(p_user_id uuid, p_operation text, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_item JSONB;
  v_changes JSONB;
  v_index INTEGER := 0;
  v_row RECORD;
  v_created BOOLEAN;
  v_work_id BIGINT;
  v_current_updated_at TIMESTAMPTZ;
  v_character_id UUID;
  v_media_id BIGINT;
  v_written JSONB := '[]'::JSONB;
  -- media id -> {version, placements: [...]}
  v_placements JSONB := '{}'::JSONB;
  v_game RECORD;
  v_orders JSONB := '{}'::JSONB;
  v_results JSONB := '[]'::JSONB;
BEGIN
  IF p_user_id IS NULL
     OR p_operation IS NULL OR p_operation NOT IN ('create', 'update', 'sync')
     OR p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array'
     OR pg_catalog.jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Credit mutation request is invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.set_config('app.mutation_origin', 'api', TRUE);

  FOR v_item IN SELECT item.value FROM pg_catalog.jsonb_array_elements(p_items) AS item(value) LOOP
    BEGIN
      v_created := FALSE;
      -- `sync` items are creates, or updates when they carry a work_id, in one transaction.
      IF p_operation = 'create' OR (p_operation = 'sync' AND NOT v_item ? 'work_id') THEN
        SELECT * INTO v_row FROM public.create_voice_actor_work_link(
          p_user_id, pg_catalog.gen_random_uuid(),
          (v_item ->> 'voice_actor_id')::BIGINT,
          (v_item ->> 'content_id')::BIGINT,
          v_item ->> 'content_type',
          v_item ->> 'language',
          (v_item ->> 'actor_person_id')::BIGINT,
          (v_item ->> 'game_character_id')::UUID,
          (v_item ->> 'movie_character_id')::UUID,
          v_item ->> 'character_name',
          v_item ->> 'performance',
          (v_item ->> 'show_character_id')::UUID
        );
        v_work_id := v_row.work_id;
        SELECT audit.action = 'create' INTO v_created
        FROM public.audit_logs AS audit WHERE audit.id = v_row.audit_log_id;
      ELSE
        v_work_id := (v_item ->> 'work_id')::BIGINT;
        v_changes := v_item - 'work_id' - 'expected_updated_at' - 'cast_rank' - 'cast_order_version';
        IF v_changes <> '{}'::JSONB THEN
          PERFORM public.update_voice_actor_work_credit(
            p_user_id, pg_catalog.gen_random_uuid(),
            v_work_id,
            (v_item ->> 'expected_updated_at')::TIMESTAMPTZ,
            v_changes
          );
        ELSIF v_item ? 'cast_rank' THEN
          -- Rank only: the credit row is not written, so check its version here.
          SELECT work.updated_at INTO v_current_updated_at
          FROM public.work AS work WHERE work.id = v_work_id FOR UPDATE;
          IF NOT FOUND THEN
            RAISE EXCEPTION 'Work not found' USING ERRCODE = 'P0002';
          END IF;
          IF v_current_updated_at IS DISTINCT FROM (v_item ->> 'expected_updated_at')::TIMESTAMPTZ THEN
            RAISE EXCEPTION 'Work changed since it was loaded' USING ERRCODE = 'PT409';
          END IF;
        ELSE
          RAISE EXCEPTION 'Voice actor work update fields are invalid' USING ERRCODE = '22023';
        END IF;
      END IF;

      IF v_item ? 'cast_rank' THEN
        SELECT work.game_character_id, project.media_id INTO v_character_id, v_media_id
        FROM public.work AS work
        JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
        WHERE work.id = v_work_id;
        IF v_character_id IS NULL THEN
          RAISE EXCEPTION 'Link the credit to a game character before ranking it' USING ERRCODE = '22023';
        END IF;
        IF pg_catalog.jsonb_typeof(v_item -> 'cast_order_version') IS DISTINCT FROM 'number'
           OR (v_placements ? v_media_id::TEXT
             AND v_placements -> v_media_id::TEXT -> 'version' <> v_item -> 'cast_order_version') THEN
          RAISE EXCEPTION 'A ranked credit needs the cast order version it was read from' USING ERRCODE = '22023';
        END IF;
        -- The same character may be ranked through several credits (languages) of one request,
        -- as long as they agree.
        IF EXISTS (
          SELECT 1 FROM pg_catalog.jsonb_array_elements(v_placements -> v_media_id::TEXT -> 'placements') AS placed(value)
          WHERE placed.value ->> 'game_character_id' = v_character_id::TEXT
            AND placed.value -> 'cast_rank' IS DISTINCT FROM v_item -> 'cast_rank'
        ) THEN
          RAISE EXCEPTION 'Credits of one character were given different ranks' USING ERRCODE = '22023';
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM pg_catalog.jsonb_array_elements(v_placements -> v_media_id::TEXT -> 'placements') AS placed(value)
          WHERE placed.value ->> 'game_character_id' = v_character_id::TEXT
        ) THEN
          v_placements := v_placements || pg_catalog.jsonb_build_object(
            v_media_id::TEXT, pg_catalog.jsonb_build_object(
              'version', v_item -> 'cast_order_version',
              'placements', COALESCE(v_placements -> v_media_id::TEXT -> 'placements', '[]'::JSONB)
                || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
                  'game_character_id', v_character_id, 'cast_rank', v_item -> 'cast_rank'))
            )
          );
        END IF;
      END IF;
      v_written := v_written || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('work_id', v_work_id, 'created', v_created)
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Credit % was rejected', v_index
        USING ERRCODE = SQLSTATE, HINT = v_index::TEXT;
    END;
    v_index := v_index + 1;
  END LOOP;

  -- No HINT here: a placement error concerns the request's ranks together, not one item.
  FOR v_game IN SELECT key AS media_id, value AS placement FROM pg_catalog.jsonb_each(v_placements) LOOP
    PERFORM private.place_game_cast_characters(
      p_user_id, v_game.media_id::BIGINT, v_game.placement -> 'placements',
      (v_game.placement ->> 'version')::BIGINT
    );
    v_orders := v_orders || pg_catalog.jsonb_build_object(
      v_game.media_id, private.game_cast_order_json(v_game.media_id::BIGINT)
    );
  END LOOP;

  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'work_id', work.id,
      'created', (written.value ->> 'created')::BOOLEAN,
      'after', public.work_credit_json(work) || pg_catalog.jsonb_build_object('cast_rank', entry.position),
      'cast_order', v_orders -> project.media_id::TEXT
    ) ORDER BY written.position), '[]'::JSONB)
  INTO v_results
  FROM pg_catalog.jsonb_array_elements(v_written) WITH ORDINALITY AS written(value, position)
  JOIN public.work AS work ON work.id = (written.value ->> 'work_id')::BIGINT
  JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
  LEFT JOIN public.game_cast_order_entries AS entry
    ON entry.game_character_id = work.game_character_id AND entry.media_id = project.media_id;
  RETURN v_results;
END;
$function$;

CREATE OR REPLACE FUNCTION public.apply_wikipedia_credits(p_content_id bigint, p_content_type text, p_language text, p_wikipedia_language text, p_page_id bigint, p_revision_id bigint, p_credits jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
            OR lower(btrim(public.saved_credit_character_name(work))) = lower(v_name)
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
      dubbing_project_id, voice_actor_id, actor_id, performance,
      movie_character_id, show_character_id, game_character_id
    ) VALUES (
      v_project_id, v_voice_actor_id, v_actor_id, 'dialogues',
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
$function$;

CREATE OR REPLACE FUNCTION public.create_voice_actor_work_link(p_user_id uuid, p_request_id uuid, p_voice_actor_id bigint, p_content_id bigint, p_content_type text, p_language text, p_actor_person_id bigint, p_character_name text, p_performance text)
 RETURNS TABLE(work_id bigint, project_id bigint, audit_log_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_project_id BIGINT;
  v_media_id BIGINT;
  v_project_count BIGINT;
  v_project_request_id UUID;
  v_role TEXT;
  v_role_lock BIGINT;
  v_fingerprint TEXT;
  v_match_count BIGINT;
  v_work public.work%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_audit_id UUID;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL
     OR p_voice_actor_id IS NULL OR p_voice_actor_id <= 0
     OR p_content_id IS NULL OR p_content_id = 0
     OR p_content_type IS NULL
     OR p_content_type NOT IN ('movie', 'tv', 'video_game', 'audiobook', 'podcast', 'advertisement', 'toy')
     OR (p_content_id < 0 AND p_content_type NOT IN ('advertisement', 'toy'))
     OR p_language IS NULL OR NOT public.is_valid_dubbing_language(p_language)
     OR (p_actor_person_id IS NOT NULL AND p_actor_person_id <= 0)
     OR p_character_name IS NULL OR length(pg_catalog.btrim(p_character_name)) = 0
     OR length(p_character_name) > 300
     OR p_performance IS NULL
     OR p_performance NOT IN ('dialogues', 'chant', 'dialogues & chant', 'bruitages', 'narration', 'ambiances', 'voice') THEN
    RAISE EXCEPTION 'Voice actor work link fields are invalid' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voice-work-request:' || p_user_id::TEXT || ':' || p_request_id::TEXT, 0)
  );
  PERFORM public.require_voice_actor_work_permission(p_user_id, p_voice_actor_id);
  IF NOT EXISTS (
    SELECT 1 FROM public.voice_actors AS voice_actor WHERE voice_actor.id = p_voice_actor_id
  ) THEN
    RAISE EXCEPTION 'Voice actor does not exist' USING ERRCODE = '23503';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'create_voice_actor_work_link',
    'voice_actor_id', p_voice_actor_id,
    'content_id', p_content_id,
    'content_type', p_content_type,
    'language', p_language,
    'actor_person_id', p_actor_person_id,
    'character_name', p_character_name,
    'performance', p_performance
  )::TEXT);
  SELECT audit.* INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_user_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint
       OR v_existing_audit.entity_type <> 'work'
       OR v_existing_audit.action NOT IN ('create', 'ensure_link') THEN
      RAISE EXCEPTION 'Request id was already used with different work data'
        USING ERRCODE = '23505';
    END IF;
    SELECT work.* INTO v_work
    FROM public.work AS work
    WHERE work.id = v_existing_audit.entity_id::BIGINT;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The work created by this request no longer exists'
        USING ERRCODE = '55000';
    END IF;
    RETURN QUERY SELECT v_work.id, v_work.dubbing_project_id, v_existing_audit.id, TRUE;
    RETURN;
  END IF;

  v_project_request_id := pg_catalog.md5(
    'voice-actor-work-project:' || p_user_id::TEXT || ':' || p_request_id::TEXT
  )::UUID;
  PERFORM pg_catalog.set_config('app.controlled_voice_actor_work_mutation', 'true', TRUE);
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_user_id::TEXT, TRUE);
  SELECT project.project_id INTO v_project_id
  FROM public.find_or_create_dubbing_project(
    p_user_id, p_voice_actor_id, v_project_request_id,
    p_content_id, p_content_type, p_language
  ) AS project;

  v_media_id := private.find_media_id(p_content_type, p_content_id);
  SELECT count(*) INTO v_project_count
  FROM public.dubbing_projects AS project
  WHERE project.media_id = v_media_id
    AND project.language = p_language;
  IF v_project_count <> 1 OR NOT EXISTS (
    SELECT 1 FROM public.dubbing_projects AS project
    WHERE project.id = v_project_id
      AND project.media_id = v_media_id
      AND project.language = p_language
  ) THEN
    RAISE EXCEPTION 'Dubbing project identity is ambiguous or invalid'
      USING ERRCODE = '55000';
  END IF;

  v_role := public.work_role_identity_key(NULL::BIGINT, p_character_name);
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'A character name is required to identify this role'
      USING ERRCODE = '22023';
  END IF;
  v_role_lock := pg_catalog.hashtextextended(
    pg_catalog.jsonb_build_array(v_project_id, p_actor_person_id, p_voice_actor_id, v_role)::TEXT,
    0
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(v_role_lock);

  SELECT count(*) INTO v_match_count
  FROM public.work AS work
  WHERE work.dubbing_project_id = v_project_id
    AND work.actor_id IS NOT DISTINCT FROM p_actor_person_id
    AND work.voice_actor_id = p_voice_actor_id
    AND work.game_character_id IS NULL
    AND public.work_role_identity_key(NULL::BIGINT, public.saved_credit_character_name(work)) = v_role;
  IF v_match_count > 1 THEN
    RAISE EXCEPTION 'Multiple work records match this role identity'
      USING ERRCODE = '55000';
  END IF;
  IF v_match_count = 1 THEN
    SELECT work.* INTO v_work
    FROM public.work AS work
    WHERE work.dubbing_project_id = v_project_id
      AND work.actor_id IS NOT DISTINCT FROM p_actor_person_id
      AND work.voice_actor_id = p_voice_actor_id
      AND work.game_character_id IS NULL
      AND public.work_role_identity_key(NULL::BIGINT, public.saved_credit_character_name(work)) = v_role
    FOR UPDATE;
    v_audit_id := public.audit_voice_actor_work_mutation(
      p_user_id, p_request_id, v_fingerprint, v_work.id, 'ensure_link',
      public.work_credit_json(v_work), public.work_credit_json(v_work),
      pg_catalog.jsonb_build_object('dubbing_project_id', v_project_id, 'voice_actor_id', p_voice_actor_id)
    );
    RETURN QUERY SELECT v_work.id, v_project_id, v_audit_id, FALSE;
    RETURN;
  END IF;

  INSERT INTO public.work (
    dubbing_project_id, actor_id, voice_actor_id, character_label_id,
    performance, status, created_by
  ) VALUES (
    v_project_id, p_actor_person_id, p_voice_actor_id, private.resolve_work_character_label(v_project_id, p_character_name),
    p_performance, 'user', p_user_id
  )
  RETURNING * INTO v_work;
  v_audit_id := public.audit_voice_actor_work_mutation(
    p_user_id, p_request_id, v_fingerprint, v_work.id, 'create',
    'null'::JSONB, public.work_credit_json(v_work),
    pg_catalog.jsonb_build_object('dubbing_project_id', v_project_id, 'voice_actor_id', p_voice_actor_id)
  );
  RETURN QUERY SELECT v_work.id, v_project_id, v_audit_id, FALSE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_voice_actor_work_link(p_user_id uuid, p_request_id uuid, p_voice_actor_id bigint, p_content_id bigint, p_content_type text, p_language text, p_actor_person_id bigint, p_game_character_id uuid, p_character_name text, p_performance text)
 RETURNS TABLE(work_id bigint, project_id bigint, audit_log_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_project_id BIGINT;
  v_media_id BIGINT;
  v_verified BOOLEAN;
  v_project_count BIGINT;
  v_project_request_id UUID;
  v_role TEXT;
  v_role_lock BIGINT;
  v_fingerprint TEXT;
  v_match_count BIGINT;
  v_work public.work%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_audit_id UUID;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL
     OR p_voice_actor_id IS NULL OR p_voice_actor_id <= 0
     OR p_content_id IS NULL OR p_content_id = 0
     OR p_content_type IS NULL
     OR p_content_type NOT IN ('movie', 'tv', 'video_game', 'audiobook', 'podcast', 'advertisement', 'toy')
     OR (p_content_id < 0 AND p_content_type NOT IN ('advertisement', 'toy'))
     OR p_language IS NULL OR NOT public.is_valid_dubbing_language(p_language)
     OR (p_actor_person_id IS NOT NULL AND p_actor_person_id <= 0)
     OR (p_game_character_id IS NOT NULL AND p_content_type <> 'video_game')
     OR p_character_name IS NULL OR length(pg_catalog.btrim(p_character_name)) = 0
     OR length(p_character_name) > 300
     OR p_performance IS NULL
     OR p_performance NOT IN ('dialogues', 'chant', 'dialogues & chant', 'bruitages', 'narration', 'ambiances', 'voice') THEN
    RAISE EXCEPTION 'Voice actor work link fields are invalid' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voice-work-request:' || p_user_id::TEXT || ':' || p_request_id::TEXT, 0)
  );
  v_verified := public.work_contribution_privilege(p_user_id, p_voice_actor_id);
  IF NOT EXISTS (
    SELECT 1 FROM public.voice_actors AS voice_actor WHERE voice_actor.id = p_voice_actor_id
  ) THEN
    RAISE EXCEPTION 'Voice actor does not exist' USING ERRCODE = '23503';
  END IF;
  IF p_game_character_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.game_characters AS character
    WHERE character.id = p_game_character_id
      AND character.media_id = private.find_media_id('video_game', p_content_id)
  ) THEN
    RAISE EXCEPTION 'Game character does not belong to this game' USING ERRCODE = '23503';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'create_voice_actor_work_link',
    'voice_actor_id', p_voice_actor_id,
    'content_id', p_content_id,
    'content_type', p_content_type,
    'language', p_language,
    'actor_person_id', p_actor_person_id,
    'game_character_id', p_game_character_id,
    'character_name', p_character_name,
    'performance', p_performance
  )::TEXT);
  SELECT audit.* INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_user_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint
       OR v_existing_audit.entity_type <> 'work'
       OR v_existing_audit.action NOT IN ('create', 'ensure_link') THEN
      RAISE EXCEPTION 'Request id was already used with different work data'
        USING ERRCODE = '23505';
    END IF;
    SELECT work.* INTO v_work
    FROM public.work AS work
    WHERE work.id = v_existing_audit.entity_id::BIGINT;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The work created by this request no longer exists'
        USING ERRCODE = '55000';
    END IF;
    RETURN QUERY SELECT v_work.id, v_work.dubbing_project_id, v_existing_audit.id, TRUE;
    RETURN;
  END IF;

  v_project_request_id := pg_catalog.md5(
    'voice-actor-work-project:' || p_user_id::TEXT || ':' || p_request_id::TEXT
  )::UUID;
  PERFORM pg_catalog.set_config('app.controlled_voice_actor_work_mutation', 'true', TRUE);
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_user_id::TEXT, TRUE);
  SELECT project.project_id INTO v_project_id
  FROM public.find_or_create_dubbing_project(
    p_user_id, p_voice_actor_id, v_project_request_id,
    p_content_id, p_content_type, p_language
  ) AS project;

  v_media_id := private.find_media_id(p_content_type, p_content_id);
  SELECT count(*) INTO v_project_count
  FROM public.dubbing_projects AS project
  WHERE project.media_id = v_media_id
    AND project.language = p_language;
  IF v_project_count <> 1 OR NOT EXISTS (
    SELECT 1 FROM public.dubbing_projects AS project
    WHERE project.id = v_project_id
      AND project.media_id = v_media_id
      AND project.language = p_language
  ) THEN
    RAISE EXCEPTION 'Dubbing project identity is ambiguous or invalid'
      USING ERRCODE = '55000';
  END IF;

  v_role := public.work_credit_role_key(p_game_character_id, NULL::UUID, NULL::UUID, p_character_name);
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'A character name is required to identify this role'
      USING ERRCODE = '22023';
  END IF;
  v_role_lock := pg_catalog.hashtextextended(
    pg_catalog.jsonb_build_array(v_project_id, p_actor_person_id, p_voice_actor_id, v_role)::TEXT,
    0
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(v_role_lock);

  SELECT count(*) INTO v_match_count
  FROM public.work AS work
  WHERE work.dubbing_project_id = v_project_id
    AND work.actor_id IS NOT DISTINCT FROM p_actor_person_id
    AND work.voice_actor_id = p_voice_actor_id
    AND public.work_credit_role_key(work.game_character_id, work.movie_character_id, work.show_character_id, public.saved_credit_character_name(work)) = v_role;
  IF v_match_count > 1 THEN
    RAISE EXCEPTION 'Multiple work records match this role identity'
      USING ERRCODE = '55000';
  END IF;
  IF v_match_count = 1 THEN
    SELECT work.* INTO v_work
    FROM public.work AS work
    WHERE work.dubbing_project_id = v_project_id
      AND work.actor_id IS NOT DISTINCT FROM p_actor_person_id
      AND work.voice_actor_id = p_voice_actor_id
      AND public.work_credit_role_key(work.game_character_id, work.movie_character_id, work.show_character_id, public.saved_credit_character_name(work)) = v_role
    FOR UPDATE;
    v_audit_id := public.audit_voice_actor_work_mutation(
      p_user_id, p_request_id, v_fingerprint, v_work.id, 'ensure_link',
      public.work_credit_json(v_work), public.work_credit_json(v_work),
      pg_catalog.jsonb_build_object('dubbing_project_id', v_project_id, 'voice_actor_id', p_voice_actor_id)
    );
    RETURN QUERY SELECT v_work.id, v_project_id, v_audit_id, FALSE;
    RETURN;
  END IF;

  INSERT INTO public.work (
    dubbing_project_id, game_character_id, actor_id, voice_actor_id, character_label_id,
    performance, status, reviewed_status, created_by
  ) VALUES (
    v_project_id, p_game_character_id, p_actor_person_id, p_voice_actor_id, private.resolve_work_character_label(v_project_id, p_character_name),
    p_performance, 'user', CASE WHEN v_verified THEN 'accepted' ELSE 'waiting' END, p_user_id
  )
  RETURNING * INTO v_work;
  v_audit_id := public.audit_voice_actor_work_mutation(
    p_user_id, p_request_id, v_fingerprint, v_work.id, 'create',
    'null'::JSONB, public.work_credit_json(v_work),
    pg_catalog.jsonb_build_object('dubbing_project_id', v_project_id, 'voice_actor_id', p_voice_actor_id)
  );
  RETURN QUERY SELECT v_work.id, v_project_id, v_audit_id, FALSE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_voice_actor_work_link(p_user_id uuid, p_request_id uuid, p_voice_actor_id bigint, p_content_id bigint, p_content_type text, p_language text, p_actor_person_id bigint, p_game_character_id uuid, p_movie_character_id uuid, p_character_name text, p_performance text, p_show_character_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(work_id bigint, project_id bigint, audit_log_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_project_id BIGINT;
  v_media_id BIGINT;
  v_verified BOOLEAN;
  v_project_count BIGINT;
  v_project_request_id UUID;
  v_role TEXT;
  v_role_lock BIGINT;
  v_fingerprint TEXT;
  v_match_count BIGINT;
  v_work public.work%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_audit_id UUID;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL
     OR p_voice_actor_id IS NULL OR p_voice_actor_id <= 0
     OR p_content_id IS NULL OR p_content_id = 0
     OR p_content_type IS NULL
     OR p_content_type NOT IN ('movie', 'tv', 'video_game', 'audiobook', 'podcast', 'advertisement', 'toy')
     OR (p_content_id < 0 AND p_content_type NOT IN ('advertisement', 'toy'))
     OR p_language IS NULL OR NOT public.is_valid_dubbing_language(p_language)
     OR (p_actor_person_id IS NOT NULL AND p_actor_person_id <= 0)
     OR (p_game_character_id IS NOT NULL AND p_content_type <> 'video_game')
     OR (p_movie_character_id IS NOT NULL AND (p_content_type <> 'movie' OR p_game_character_id IS NOT NULL OR p_show_character_id IS NOT NULL))
     OR (p_show_character_id IS NOT NULL AND (p_content_type <> 'tv' OR p_game_character_id IS NOT NULL OR p_movie_character_id IS NOT NULL))
     OR (p_character_name IS NULL AND num_nonnulls(p_game_character_id, p_movie_character_id, p_show_character_id) = 0)
     OR (p_character_name IS NOT NULL AND length(pg_catalog.btrim(p_character_name)) NOT BETWEEN 1 AND 300)
     OR p_performance IS NULL
     OR p_performance NOT IN ('dialogues', 'chant', 'dialogues & chant', 'bruitages', 'narration', 'ambiances', 'voice') THEN
    RAISE EXCEPTION 'Voice actor work link fields are invalid' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voice-work-request:' || p_user_id::TEXT || ':' || p_request_id::TEXT, 0)
  );
  v_verified := public.work_contribution_privilege(p_user_id, p_voice_actor_id);
  IF NOT EXISTS (
    SELECT 1 FROM public.voice_actors AS voice_actor WHERE voice_actor.id = p_voice_actor_id
  ) THEN
    RAISE EXCEPTION 'Voice actor does not exist' USING ERRCODE = '23503';
  END IF;
  IF p_game_character_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.game_characters AS character
    WHERE character.id = p_game_character_id
      AND character.media_id = private.find_media_id('video_game', p_content_id)
  ) THEN
    RAISE EXCEPTION 'Game character does not belong to this game' USING ERRCODE = '23503';
  END IF;
  IF p_movie_character_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.movie_characters AS character
    WHERE character.id = p_movie_character_id
      AND character.media_id = private.find_media_id('movie', p_content_id)
  ) THEN
    RAISE EXCEPTION 'Movie character does not belong to this movie' USING ERRCODE = '23503';
  END IF;
  IF p_show_character_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.show_characters AS character
    WHERE character.id = p_show_character_id
      AND character.media_id = private.find_media_id('tv', p_content_id)
  ) THEN
    RAISE EXCEPTION 'Show character does not belong to this show' USING ERRCODE = '23503';
  END IF;

  v_fingerprint := pg_catalog.md5((pg_catalog.jsonb_build_object(
    'operation', 'create_voice_actor_work_link',
    'voice_actor_id', p_voice_actor_id,
    'content_id', p_content_id,
    'content_type', p_content_type,
    'language', p_language,
    'actor_person_id', p_actor_person_id,
    'game_character_id', p_game_character_id,
    'movie_character_id', p_movie_character_id,
    'character_name', p_character_name,
    'performance', p_performance
  ) || CASE WHEN p_show_character_id IS NULL THEN '{}'::JSONB
    ELSE pg_catalog.jsonb_build_object('show_character_id', p_show_character_id) END)::TEXT);
  SELECT audit.* INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_user_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint
       OR v_existing_audit.entity_type <> 'work'
       OR v_existing_audit.action NOT IN ('create', 'ensure_link') THEN
      RAISE EXCEPTION 'Request id was already used with different work data'
        USING ERRCODE = '23505';
    END IF;
    SELECT work.* INTO v_work
    FROM public.work AS work
    WHERE work.id = v_existing_audit.entity_id::BIGINT;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The work created by this request no longer exists'
        USING ERRCODE = '55000';
    END IF;
    RETURN QUERY SELECT v_work.id, v_work.dubbing_project_id, v_existing_audit.id, TRUE;
    RETURN;
  END IF;

  v_project_request_id := pg_catalog.md5(
    'voice-actor-work-project:' || p_user_id::TEXT || ':' || p_request_id::TEXT
  )::UUID;
  PERFORM pg_catalog.set_config('app.controlled_voice_actor_work_mutation', 'true', TRUE);
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_user_id::TEXT, TRUE);
  SELECT project.project_id INTO v_project_id
  FROM public.find_or_create_dubbing_project(
    p_user_id, p_voice_actor_id, v_project_request_id,
    p_content_id, p_content_type, p_language
  ) AS project;

  v_media_id := private.find_media_id(p_content_type, p_content_id);
  SELECT count(*) INTO v_project_count
  FROM public.dubbing_projects AS project
  WHERE project.media_id = v_media_id
    AND project.language = p_language;
  IF v_project_count <> 1 OR NOT EXISTS (
    SELECT 1 FROM public.dubbing_projects AS project
    WHERE project.id = v_project_id
      AND project.media_id = v_media_id
      AND project.language = p_language
  ) THEN
    RAISE EXCEPTION 'Dubbing project identity is ambiguous or invalid'
      USING ERRCODE = '55000';
  END IF;

  v_role := public.work_credit_role_key(p_game_character_id, p_movie_character_id, p_show_character_id, p_character_name);
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'A character name is required to identify this role'
      USING ERRCODE = '22023';
  END IF;
  v_role_lock := pg_catalog.hashtextextended(
    pg_catalog.jsonb_build_array(v_project_id, p_actor_person_id, p_voice_actor_id, v_role)::TEXT,
    0
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(v_role_lock);

  SELECT count(*) INTO v_match_count
  FROM public.work AS work
  WHERE work.dubbing_project_id = v_project_id
    AND work.actor_id IS NOT DISTINCT FROM p_actor_person_id
    AND work.voice_actor_id = p_voice_actor_id
    AND public.work_credit_role_key(work.game_character_id, work.movie_character_id, work.show_character_id, public.saved_credit_character_name(work)) = v_role;
  IF v_match_count > 1 THEN
    RAISE EXCEPTION 'Multiple work records match this role identity'
      USING ERRCODE = '55000';
  END IF;
  IF v_match_count = 1 THEN
    SELECT work.* INTO v_work
    FROM public.work AS work
    WHERE work.dubbing_project_id = v_project_id
      AND work.actor_id IS NOT DISTINCT FROM p_actor_person_id
      AND work.voice_actor_id = p_voice_actor_id
      AND public.work_credit_role_key(work.game_character_id, work.movie_character_id, work.show_character_id, public.saved_credit_character_name(work)) = v_role
    FOR UPDATE;
    v_audit_id := public.audit_voice_actor_work_mutation(
      p_user_id, p_request_id, v_fingerprint, v_work.id, 'ensure_link',
      public.work_credit_json(v_work), public.work_credit_json(v_work),
      pg_catalog.jsonb_build_object('dubbing_project_id', v_project_id, 'voice_actor_id', p_voice_actor_id)
    );
    RETURN QUERY SELECT v_work.id, v_project_id, v_audit_id, FALSE;
    RETURN;
  END IF;

  -- An unlinked credit of the same voice actor and role name is the credit being linked: stop and let
  -- the caller link it in place (keeping its id and votes) instead of adding a second credit.
  IF (p_movie_character_id IS NOT NULL OR p_show_character_id IS NOT NULL) AND EXISTS (
    SELECT 1
    FROM public.work AS twin
    WHERE twin.dubbing_project_id = v_project_id
      AND twin.voice_actor_id = p_voice_actor_id
      AND twin.movie_character_id IS NULL
      AND twin.show_character_id IS NULL
      AND twin.game_character_id IS NULL
      AND public.work_role_identity_key(NULL::BIGINT, public.saved_credit_character_name(twin))
        = public.work_role_identity_key(NULL::BIGINT, p_character_name)
  ) THEN
    RAISE EXCEPTION 'A credit with this role name is not linked to the character yet; link it'
      USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.work (
    dubbing_project_id, game_character_id, movie_character_id, show_character_id, actor_id, voice_actor_id, character_label_id,
    performance, status, reviewed_status, created_by
  ) VALUES (
    v_project_id, p_game_character_id, p_movie_character_id, p_show_character_id, p_actor_person_id, p_voice_actor_id, private.resolve_work_character_label(v_project_id, p_character_name),
    p_performance, 'user', CASE WHEN v_verified THEN 'accepted' ELSE 'waiting' END, p_user_id
  )
  RETURNING * INTO v_work;
  v_audit_id := public.audit_voice_actor_work_mutation(
    p_user_id, p_request_id, v_fingerprint, v_work.id, 'create',
    'null'::JSONB, public.work_credit_json(v_work),
    pg_catalog.jsonb_build_object('dubbing_project_id', v_project_id, 'voice_actor_id', p_voice_actor_id)
  );
  RETURN QUERY SELECT v_work.id, v_project_id, v_audit_id, FALSE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.find_duplicate_work_groups(p_after_group_id bigint DEFAULT 0, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  WITH duplicate_groups AS (
    SELECT
      w.dubbing_project_id,
      w.actor_id,
      w.voice_actor_id,
      public.work_credit_role_key(w.game_character_id, w.movie_character_id, w.show_character_id, public.saved_credit_character_name(w)) AS role_key,
      min(w.id) AS group_id,
      count(*) AS group_size
    FROM public.work AS w
    WHERE public.work_credit_role_key(w.game_character_id, w.movie_character_id, w.show_character_id, public.saved_credit_character_name(w)) IS NOT NULL
    GROUP BY w.dubbing_project_id, w.actor_id, w.voice_actor_id,
      public.work_credit_role_key(w.game_character_id, w.movie_character_id, w.show_character_id, public.saved_credit_character_name(w))
    HAVING count(*) > 1
  ),
  page_groups AS (
    SELECT *
    FROM duplicate_groups
    WHERE group_id > GREATEST(COALESCE(p_after_group_id, 0), 0)
    ORDER BY group_id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100) + 1
  ),
  page_items AS (
    SELECT
      g.*,
      jsonb_agg(
        public.work_credit_json(w) || jsonb_build_object(
          'voteCount', COALESCE(v.vote_count, 0),
          'upVotes', COALESCE(v.up_votes, 0),
          'downVotes', COALESCE(v.down_votes, 0),
          'voiceActor', CASE WHEN va.id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', va.id, 'firstName', va.firstname, 'lastName', va.lastname
          ) END
        ) ORDER BY w.id
      ) AS works,
      jsonb_build_object(
        'id', dp.id,
        'contentId', media.content_id,
        'contentType', media.kind,
        'language', dp.language
      ) AS project
    FROM page_groups AS g
    JOIN public.work AS w
      ON w.dubbing_project_id IS NOT DISTINCT FROM g.dubbing_project_id
      AND w.actor_id IS NOT DISTINCT FROM g.actor_id
      AND w.voice_actor_id IS NOT DISTINCT FROM g.voice_actor_id
      AND public.work_credit_role_key(w.game_character_id, w.movie_character_id, w.show_character_id, public.saved_credit_character_name(w)) = g.role_key
    JOIN public.dubbing_projects AS dp ON dp.id = g.dubbing_project_id
    JOIN public.media AS media ON media.id = dp.media_id
    LEFT JOIN public.voice_actors AS va ON va.id = w.voice_actor_id
    LEFT JOIN LATERAL (
      SELECT
        count(*) AS vote_count,
        count(*) FILTER (WHERE vote_type = 'up') AS up_votes,
        count(*) FILTER (WHERE vote_type = 'down') AS down_votes
      FROM public.votes
      WHERE work_id = w.id
    ) AS v ON true
    GROUP BY g.dubbing_project_id, g.actor_id, g.voice_actor_id, g.role_key,
      g.group_id, g.group_size, dp.id, media.id, media.kind, media.content_id, dp.language
    ORDER BY g.group_id
  ),
  limited AS (
    SELECT * FROM page_items ORDER BY group_id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100)
  )
  SELECT jsonb_build_object(
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'groupId', group_id,
        'groupSize', group_size,
        'identity', jsonb_build_object(
          'dubbingProjectId', dubbing_project_id,
          'actorId', actor_id,
          'voiceActorId', voice_actor_id,
          'roleKey', role_key
        ),
        'project', project,
        'works', works
      ) ORDER BY group_id)
      FROM limited
    ), '[]'::jsonb),
    'nextCursor', CASE
      WHEN (SELECT count(*) FROM page_items) > LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100)
      THEN (
        SELECT group_id FROM page_items
        ORDER BY group_id
        OFFSET GREATEST(LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100) - 1, 0) LIMIT 1
      )
      ELSE NULL
    END,
    'totalGroups', (SELECT count(*) FROM duplicate_groups)
  );
$function$;

CREATE OR REPLACE FUNCTION public.find_work_role_identity_matches(p_work_ids bigint[], p_character_id bigint, p_character_name text)
 RETURNS bigint[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT COALESCE(pg_catalog.array_agg(work.id), ARRAY[]::bigint[])
  FROM public.work
  WHERE work.id = ANY(p_work_ids)
    AND work.game_character_id IS NULL
    AND public.work_role_identity_key(p_character_id, p_character_name) IS NOT NULL
    AND public.work_role_identity_key(NULL::bigint, public.saved_credit_character_name(work))
      = public.work_role_identity_key(p_character_id, p_character_name);
$function$;

CREATE OR REPLACE FUNCTION public.guard_voice_actor_work_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin') THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.voice_actor_id IS DISTINCT FROM NEW.voice_actor_id THEN
    RAISE EXCEPTION 'Voice actor work assignment changes must use a controlled operation'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT'
     AND NEW.voice_actor_id IS NOT NULL
     AND NEW.status = 'user' THEN
    RAISE EXCEPTION 'Voice actor work links must use a controlled operation'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE'
     AND (OLD.voice_actor_id IS NOT NULL OR NEW.voice_actor_id IS NOT NULL)
     AND NEW.performance IS DISTINCT FROM OLD.performance THEN
    -- process-credits is a separate admin-only import path that sets these
    -- three fields together. Keep that existing writer working until its
    -- dedicated audited import slice; reject performance-only/editor writes.
    IF current_user = 'service_role'
       AND NEW.status = 'validated'
       AND (to_jsonb(NEW) - ARRAY['performance', 'status', 'character_label_id', 'updated_at', 'updated_by']::TEXT[])
         IS NOT DISTINCT FROM
           (to_jsonb(OLD) - ARRAY['performance', 'status', 'character_label_id', 'updated_at', 'updated_by']::TEXT[]) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Voice actor performance updates must use a controlled operation'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' AND OLD.voice_actor_id IS NOT NULL THEN
    RAISE EXCEPTION 'Voice actor work deletion must use a controlled operation'
      USING ERRCODE = '42501';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.merge_work_duplicates_atomic(p_canonical_id bigint, p_work_ids bigint[], p_updates jsonb, p_admin_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_identity public.work%ROWTYPE;
  v_role_key text;
  v_lock_key bigint;
  v_supplied_ids bigint[];
  v_actual_ids bigint[];
  v_previous_values jsonb;
  v_vote_count bigint;
  v_collapsed_vote_count bigint;
BEGIN
  IF p_canonical_id IS NULL OR p_admin_id IS NULL OR p_updates IS NULL
     OR jsonb_typeof(p_updates) <> 'object' THEN
    RAISE EXCEPTION 'invalid duplicate merge input' USING ERRCODE = '22023';
  END IF;
  IF p_updates - ARRAY['performance','status','reviewed_status','note','character_name']::text[] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'unsupported work fields' USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(DISTINCT id ORDER BY id) INTO v_supplied_ids
  FROM unnest(COALESCE(p_work_ids, ARRAY[]::bigint[])) AS ids(id);
  IF cardinality(v_supplied_ids) < 2 OR p_canonical_id <> ALL(v_supplied_ids) THEN
    RAISE EXCEPTION 'invalid duplicate group' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_identity FROM public.work WHERE id = p_canonical_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'duplicate group changed' USING ERRCODE = 'PT409';
  END IF;
  v_role_key := public.work_credit_role_key(v_identity.game_character_id, v_identity.movie_character_id, v_identity.show_character_id, public.saved_credit_character_name(v_identity));
  IF v_role_key IS NULL THEN
    RAISE EXCEPTION 'ambiguous work roles cannot be merged' USING ERRCODE = '22023';
  END IF;
  v_lock_key := pg_catalog.hashtextextended(pg_catalog.jsonb_build_array(
    v_identity.dubbing_project_id, v_identity.actor_id, v_identity.voice_actor_id, v_role_key
  )::text, 0);
  PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_key);

  PERFORM 1 FROM public.work WHERE id = ANY(v_supplied_ids) ORDER BY id FOR UPDATE;
  SELECT array_agg(id ORDER BY id) INTO v_actual_ids
  FROM public.work AS work
  WHERE dubbing_project_id IS NOT DISTINCT FROM v_identity.dubbing_project_id
    AND actor_id IS NOT DISTINCT FROM v_identity.actor_id
    AND voice_actor_id IS NOT DISTINCT FROM v_identity.voice_actor_id
    AND public.work_credit_role_key(game_character_id, movie_character_id, show_character_id, public.saved_credit_character_name(work)) = v_role_key;
  IF v_actual_ids IS DISTINCT FROM v_supplied_ids THEN
    RAISE EXCEPTION 'duplicate group changed' USING ERRCODE = 'PT409';
  END IF;

  IF p_updates ? 'character_name'
     AND v_identity.game_character_id IS NULL
     AND public.work_role_identity_key(NULL, p_updates->>'character_name') IS DISTINCT FROM v_role_key THEN
    RAISE EXCEPTION 'final role name cannot change merge identity' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(public.work_credit_json(work_row) ORDER BY work_row.id) INTO v_previous_values
  FROM public.work AS work_row WHERE work_row.id = ANY(v_actual_ids);

  PERFORM 1 FROM public.votes WHERE work_id = ANY(v_actual_ids) ORDER BY id FOR UPDATE;
  SELECT count(*) INTO v_vote_count FROM public.votes WHERE work_id = ANY(v_actual_ids);
  WITH ranked_votes AS (
    SELECT id, row_number() OVER (
      PARTITION BY user_id ORDER BY created_at DESC NULLS LAST, id DESC
    ) AS vote_rank
    FROM public.votes WHERE work_id = ANY(v_actual_ids)
  ), deleted_votes AS (
    DELETE FROM public.votes AS vote
    USING ranked_votes AS ranked
    WHERE vote.id = ranked.id AND ranked.vote_rank > 1
    RETURNING vote.id
  )
  SELECT count(*) INTO v_collapsed_vote_count FROM deleted_votes;

  WITH ranked_votes AS (
    SELECT id, row_number() OVER (
      PARTITION BY user_id ORDER BY created_at DESC NULLS LAST, id DESC
    ) AS vote_rank
    FROM public.votes WHERE work_id = ANY(v_actual_ids)
  )
  UPDATE public.votes AS vote
  SET work_id = p_canonical_id
  FROM ranked_votes AS ranked
  WHERE vote.id = ranked.id AND ranked.vote_rank = 1 AND vote.work_id <> p_canonical_id;

  UPDATE public.work
  SET performance = CASE WHEN p_updates ? 'performance' THEN p_updates->>'performance' ELSE performance END,
      status = CASE WHEN p_updates ? 'status' THEN p_updates->>'status' ELSE status END,
      reviewed_status = CASE WHEN p_updates ? 'reviewed_status' THEN p_updates->>'reviewed_status' ELSE reviewed_status END,
      note = CASE WHEN p_updates ? 'note' THEN p_updates->>'note' ELSE note END,
      character_label_id = CASE WHEN p_updates ? 'character_name'
        THEN private.resolve_work_character_label(dubbing_project_id, p_updates->>'character_name')
        ELSE character_label_id END,
      updated_at = pg_catalog.now(),
      updated_by = p_admin_id
  WHERE id = p_canonical_id;

  -- A movie character link of a merged credit survives on the credit that is kept.
  UPDATE public.work
  SET movie_character_id = (
    SELECT merged.movie_character_id FROM public.work AS merged
    WHERE merged.id = ANY(v_actual_ids) AND merged.movie_character_id IS NOT NULL
    ORDER BY merged.id
    LIMIT 1
  )
  WHERE id = p_canonical_id AND movie_character_id IS NULL;

  DELETE FROM public.work WHERE id = ANY(v_actual_ids) AND id <> p_canonical_id;
  INSERT INTO public.audit_logs (action, entity_id, entity_type, new_value, previous_value, user_id)
  VALUES (
    'merge_duplicate', p_canonical_id::text, 'work',
    p_updates || jsonb_build_object('mergedIds', to_jsonb(array_remove(v_actual_ids, p_canonical_id))),
    jsonb_build_object('works', v_previous_values), p_admin_id
  );

  RETURN jsonb_build_object(
    'canonicalId', p_canonical_id,
    'mergedIds', to_jsonb(array_remove(v_actual_ids, p_canonical_id)),
    'preservedVotes', v_vote_count - v_collapsed_vote_count,
    'collapsedVotes', v_collapsed_vote_count
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.prevent_duplicate_work_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_new_role_key TEXT;
  v_old_role_key TEXT;
  v_new_lock_key BIGINT;
  v_old_lock_key BIGINT;
BEGIN
  v_new_role_key := public.work_credit_role_key(NEW.game_character_id, NEW.movie_character_id, NEW.show_character_id, public.saved_credit_character_name(NEW)
  );

  IF TG_OP = 'UPDATE' THEN
    v_old_role_key := public.work_credit_role_key(OLD.game_character_id, OLD.movie_character_id, OLD.show_character_id, public.saved_credit_character_name(OLD)
    );
    IF ROW(NEW.dubbing_project_id, NEW.actor_id, NEW.voice_actor_id, v_new_role_key)
       IS NOT DISTINCT FROM
       ROW(OLD.dubbing_project_id, OLD.actor_id, OLD.voice_actor_id, v_old_role_key) THEN
      RETURN NEW;
    END IF;

    IF v_old_role_key IS NOT NULL THEN
      v_old_lock_key := pg_catalog.hashtextextended(
        pg_catalog.jsonb_build_array(OLD.dubbing_project_id, OLD.actor_id, OLD.voice_actor_id, v_old_role_key)::TEXT,
        0
      );
    END IF;
  END IF;

  IF v_new_role_key IS NOT NULL THEN
    v_new_lock_key := pg_catalog.hashtextextended(
      pg_catalog.jsonb_build_array(NEW.dubbing_project_id, NEW.actor_id, NEW.voice_actor_id, v_new_role_key)::TEXT,
      0
    );
  END IF;

  IF TG_OP = 'UPDATE' AND v_old_lock_key IS NOT NULL AND v_new_lock_key IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(LEAST(v_old_lock_key, v_new_lock_key));
    IF v_old_lock_key <> v_new_lock_key THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(GREATEST(v_old_lock_key, v_new_lock_key));
    END IF;
  ELSIF v_old_lock_key IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(v_old_lock_key);
  ELSIF v_new_lock_key IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(v_new_lock_key);
  END IF;

  IF v_new_role_key IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.work AS existing
    WHERE existing.dubbing_project_id IS NOT DISTINCT FROM NEW.dubbing_project_id
      AND existing.actor_id IS NOT DISTINCT FROM NEW.actor_id
      AND existing.voice_actor_id IS NOT DISTINCT FROM NEW.voice_actor_id
      AND public.work_credit_role_key(existing.game_character_id, existing.movie_character_id, existing.show_character_id, public.saved_credit_character_name(existing)
      ) = v_new_role_key
      AND (TG_OP <> 'UPDATE' OR existing.id <> OLD.id)
  ) THEN
    RAISE EXCEPTION 'duplicate work assignment already exists'
      USING ERRCODE = '23505', CONSTRAINT = 'work_unique_assignment_role_aware';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_wikipedia_credit_review(p_admin_id uuid, p_review_id bigint, p_action text, p_role_id uuid, p_role_name text, p_voice_actor_id bigint, p_existing_work_id bigint, p_actor_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_review public.wikipedia_credit_review%ROWTYPE;
  v_media public.media%ROWTYPE;
  v_media_id bigint;
  v_work public.work%ROWTYPE;
  v_role_id uuid := p_role_id;
  v_role_name text := NULLIF(btrim(p_role_name), '');
  v_voice_actor_id bigint := p_voice_actor_id;
  v_actor_id bigint;
  v_work_id bigint;
  v_request_id uuid := gen_random_uuid();
  v_firstname text;
  v_lastname text;
  v_voice_matches bigint[];
  v_role_field text;
  v_existing_voice_actor public.voice_actors%ROWTYPE;
BEGIN
  PERFORM private.assert_character_admin(p_admin_id);
  IF p_review_id IS NULL OR p_review_id <= 0
    OR p_action IS NULL OR p_action NOT IN ('publish', 'dismiss')
    OR (p_action = 'publish' AND (num_nonnulls(p_role_id, v_role_name) <> 1
      OR length(v_role_name) > 300 OR p_voice_actor_id <= 0 OR p_existing_work_id <= 0 OR p_actor_id <= 0
      OR (p_existing_work_id IS NOT NULL AND p_actor_id IS NOT NULL)))
    OR (p_action = 'dismiss' AND num_nonnulls(p_role_id, v_role_name, p_voice_actor_id, p_existing_work_id, p_actor_id) <> 0) THEN
    RAISE EXCEPTION 'Invalid Wikipedia credit review decision' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_review FROM public.wikipedia_credit_review WHERE id = p_review_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Wikipedia credit review not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'wikipedia-credit:' || v_review.content_type || ':' || v_review.content_id::text, 0));
  SELECT * INTO STRICT v_review FROM public.wikipedia_credit_review WHERE id = p_review_id FOR UPDATE;
  IF v_review.resolved_at IS NOT NULL THEN
    RAISE EXCEPTION 'This Wikipedia credit has already been reviewed' USING ERRCODE = 'PT409';
  END IF;

  IF p_action = 'dismiss' THEN
    UPDATE public.wikipedia_credit_review
    SET resolution = 'dismissed', resolved_at = clock_timestamp(), resolved_by = p_admin_id
    WHERE id = v_review.id;
    RETURN NULL;
  END IF;

  v_media_id := private.resolve_media(v_review.content_type, v_review.content_id);
  SELECT * INTO STRICT v_media FROM public.media WHERE id = v_media_id;
  IF v_media.kind NOT IN ('movie', 'tv', 'video_game') OR (v_media.kind = 'video_game' AND p_actor_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid media for Wikipedia credit review' USING ERRCODE = '22023';
  END IF;
  v_role_field := CASE v_media.kind
    WHEN 'movie' THEN 'movie_character_id' WHEN 'tv' THEN 'show_character_id' ELSE 'game_character_id' END;

  IF v_role_id IS NULL THEN
    CASE v_media.kind
      WHEN 'movie' THEN
        v_role_id := (public.api_create_movie_character(p_admin_id, v_request_id, v_media.content_id, v_role_name)->>'movie_character_id')::uuid;
      WHEN 'tv' THEN
        v_role_id := (public.api_create_show_character(p_admin_id, v_request_id, v_media.content_id, v_role_name)->>'show_character_id')::uuid;
      ELSE
        v_role_id := (public.api_create_game_character(p_admin_id, v_request_id, v_media.content_id, v_role_name, NULL)->>'game_character_id')::uuid;
    END CASE;
  END IF;
  CASE v_media.kind
    WHEN 'movie' THEN
      SELECT name INTO v_role_name FROM public.movie_characters WHERE id = v_role_id AND media_id = v_media.id;
    WHEN 'tv' THEN
      SELECT name INTO v_role_name FROM public.show_characters WHERE id = v_role_id AND media_id = v_media.id;
    ELSE
      SELECT name INTO v_role_name FROM public.game_characters WHERE id = v_role_id AND media_id = v_media.id;
  END CASE;
  IF v_role_name IS NULL THEN
    RAISE EXCEPTION 'Character role is not registered for this title' USING ERRCODE = '23503';
  END IF;

  IF p_existing_work_id IS NOT NULL THEN
    SELECT work.* INTO v_work
    FROM public.work JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
    WHERE work.id = p_existing_work_id AND project.media_id = v_media.id AND project.language = v_review.language
    FOR UPDATE OF work;
    IF NOT FOUND OR (v_voice_actor_id IS NOT NULL AND v_work.voice_actor_id IS DISTINCT FROM v_voice_actor_id)
      OR v_work.voice_actor_id IS NULL
      OR (num_nonnulls(v_work.movie_character_id, v_work.show_character_id, v_work.game_character_id) > 0
        AND v_role_id IS DISTINCT FROM COALESCE(v_work.movie_character_id, v_work.show_character_id, v_work.game_character_id)) THEN
      RAISE EXCEPTION 'The existing credit does not match this review' USING ERRCODE = 'PT409';
    END IF;
    IF v_voice_actor_id IS NULL THEN
      SELECT * INTO STRICT v_existing_voice_actor FROM public.voice_actors WHERE id = v_work.voice_actor_id;
      IF lower(v_existing_voice_actor.firstname) IS DISTINCT FROM lower(btrim(v_review.evidence->>'firstname'))
        OR lower(v_existing_voice_actor.lastname) IS DISTINCT FROM lower(btrim(v_review.evidence->>'lastname')) THEN
        RAISE EXCEPTION 'Choose the existing credit’s voice actor explicitly' USING ERRCODE = 'PT409';
      END IF;
    END IF;
    IF num_nonnulls(v_work.movie_character_id, v_work.show_character_id, v_work.game_character_id) = 0 THEN
      IF EXISTS (
        SELECT 1 FROM public.work AS linked
        WHERE linked.dubbing_project_id = v_work.dubbing_project_id
          AND linked.voice_actor_id = v_work.voice_actor_id
          AND v_role_id IN (linked.movie_character_id, linked.show_character_id, linked.game_character_id)
      ) THEN
        RAISE EXCEPTION 'A linked credit already exists for this role and voice actor' USING ERRCODE = 'PT409';
      END IF;
      PERFORM public.update_voice_actor_work_credit(p_admin_id, gen_random_uuid(), v_work.id,
        v_work.updated_at, jsonb_build_object(v_role_field, v_role_id)
          || CASE WHEN v_media.kind = 'video_game' THEN jsonb_build_object('actor_id', NULL) ELSE '{}'::jsonb END);
    END IF;
    v_work_id := v_work.id;
  ELSE
    IF v_voice_actor_id IS NULL THEN
      v_firstname := btrim(v_review.evidence->>'firstname');
      v_lastname := btrim(v_review.evidence->>'lastname');
      PERFORM pg_advisory_xact_lock(hashtextextended(lower(v_firstname) || E'\x1f' || lower(v_lastname), 0));
      SELECT array_agg(id) INTO v_voice_matches FROM public.voice_actors
      WHERE lower(firstname) = lower(v_firstname) AND lower(lastname) = lower(v_lastname);
      IF cardinality(v_voice_matches) > 1 THEN
        RAISE EXCEPTION 'Select the correct voice actor from the matching records' USING ERRCODE = 'PT409';
      END IF;
      v_voice_actor_id := v_voice_matches[1];
      IF v_voice_actor_id IS NULL THEN
        INSERT INTO public.voice_actors (firstname, lastname) VALUES (v_firstname, v_lastname)
        ON CONFLICT (firstname, lastname) DO NOTHING
        RETURNING id INTO v_voice_actor_id;
        IF v_voice_actor_id IS NULL THEN
          SELECT id INTO STRICT v_voice_actor_id FROM public.voice_actors
          WHERE firstname = v_firstname AND lastname = v_lastname;
        END IF;
      END IF;
    END IF;
    v_actor_id := CASE WHEN v_media.kind <> 'video_game'
      THEN COALESCE(p_actor_id, (v_review.evidence->>'actor_id')::bigint) END;

    -- Reuse a linked credit even when the editor chose a different or blank cast person.
    SELECT work.id INTO v_work_id
    FROM public.work JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
    WHERE project.media_id = v_media.id AND project.language = v_review.language
      AND work.voice_actor_id = v_voice_actor_id
      AND v_role_id IN (work.movie_character_id, work.show_character_id, work.game_character_id)
    ORDER BY work.id LIMIT 1;
    IF v_work_id IS NULL THEN
      IF v_review.reason = 'existing_credit' OR EXISTS (
        SELECT 1 FROM public.work JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
        WHERE project.media_id = v_media.id AND project.language = v_review.language
          AND work.voice_actor_id = v_voice_actor_id
          AND num_nonnulls(work.movie_character_id, work.show_character_id, work.game_character_id) = 0
          AND ((v_actor_id IS NOT NULL AND work.actor_id = v_actor_id)
            OR work.actor_id::text IN (v_review.evidence->>'role_reference', v_review.evidence->>'legacy_actor_id')
            OR lower(btrim(public.saved_credit_character_name(work))) IN (lower(v_role_name), lower(btrim(v_review.evidence->>'source_character_name')))
            OR lower(btrim(work.performance)) IN (lower(v_role_name), lower(btrim(v_review.evidence->>'source_character_name'))))
      ) THEN
        RAISE EXCEPTION 'Select the existing credit to link it instead of creating a duplicate' USING ERRCODE = 'PT409';
      END IF;
      SELECT linked.work_id INTO STRICT v_work_id
      FROM public.create_voice_actor_work_link(
        p_admin_id, gen_random_uuid(), v_voice_actor_id, v_media.content_id,
        v_media.kind, v_review.language, v_actor_id,
        CASE WHEN v_media.kind = 'video_game' THEN v_role_id END,
        CASE WHEN v_media.kind = 'movie' THEN v_role_id END,
        NULL, 'dialogues',
        CASE WHEN v_media.kind = 'tv' THEN v_role_id END
      ) AS linked;
    END IF;
  END IF;

  UPDATE public.wikipedia_credit_review
  SET resolution = 'published', resolved_at = clock_timestamp(), resolved_by = p_admin_id, work_id = v_work_id
  WHERE id = v_review.id;
  RETURN v_work_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_admin_credit_import(p_admin_id uuid, p_request_id uuid, p_content_id bigint, p_content_type text, p_language text, p_voice_actor_id bigint, p_voice_actor_firstname text, p_voice_actor_lastname text, p_work_actor_id bigint, p_character_name text)
 RETURNS TABLE(work_id bigint, project_id bigint, voice_actor_id bigint, audit_log_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_admin_role TEXT;
  v_project_id BIGINT;
  v_project_request_id UUID;
  v_voice_actor_id BIGINT;
  v_voice_actor_request_id UUID;
  v_work_request_id UUID;
  v_legacy_voice_actor_id BIGINT;
  v_voice_actor_result JSONB;
  v_voice_actor_firstname TEXT;
  v_voice_actor_lastname TEXT;
  v_fingerprint TEXT;
  v_role_identity TEXT;
  v_role_match_count BIGINT;
  v_work public.work%ROWTYPE;
  v_work_before public.work%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_existing_request private.admin_credit_import_requests%ROWTYPE;
  v_result JSONB;
  v_audit_id UUID;
  v_action TEXT;
BEGIN
  IF p_admin_id IS NULL OR p_request_id IS NULL
     OR p_content_id IS NULL OR p_content_id = 0
     OR p_content_type IS NULL
     OR p_content_type NOT IN (
       'movie', 'tv', 'video_game', 'audiobook', 'podcast', 'advertisement', 'toy'
     )
     OR (p_content_id < 0 AND p_content_type NOT IN ('advertisement', 'toy'))
     OR p_language IS NULL OR NOT public.is_valid_dubbing_language(p_language)
     OR (p_voice_actor_id IS NOT NULL AND p_voice_actor_id <= 0)
     OR (p_voice_actor_id IS NULL AND (
       p_voice_actor_firstname IS NULL
       OR pg_catalog.length(pg_catalog.btrim(p_voice_actor_firstname)) NOT BETWEEN 1 AND 120
       OR p_voice_actor_lastname IS NULL
       OR pg_catalog.length(pg_catalog.btrim(p_voice_actor_lastname)) NOT BETWEEN 1 AND 120
     ))
     OR (p_work_actor_id IS NOT NULL AND p_work_actor_id <= 0)
     OR (p_character_name IS NOT NULL AND (
       pg_catalog.length(p_character_name) > 300
       OR pg_catalog.btrim(p_character_name) = ''
     )) THEN
    RAISE EXCEPTION 'Admin credit import fields are invalid'
      USING ERRCODE = '22023';
  END IF;

  SELECT users.raw_app_meta_data ->> 'role'
  INTO v_admin_role
  FROM auth.users AS users
  WHERE users.id = p_admin_id
  FOR SHARE;
  IF NOT FOUND OR v_admin_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can import credits'
      USING ERRCODE = '42501';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'save_admin_credit_import',
    'content_id', p_content_id,
    'content_type', p_content_type,
    'language', p_language,
    'voice_actor_id', p_voice_actor_id,
    'voice_actor_name', CASE WHEN p_voice_actor_id IS NULL THEN
      pg_catalog.jsonb_build_object(
        'firstname', pg_catalog.btrim(p_voice_actor_firstname),
        'lastname', pg_catalog.btrim(p_voice_actor_lastname)
      )
      ELSE NULL::JSONB
    END,
    'work_actor_id', p_work_actor_id,
    -- The key stays (always null) so a request stored before the argument was dropped still replays.
    'character_id', NULL::BIGINT,
    'character_name', p_character_name,
    'performance', 'dialogues',
    'status', 'validated'
  )::TEXT);

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'admin-credit-import-request:' || p_admin_id::TEXT || ':' || p_request_id::TEXT,
      0
    )
  );

  SELECT request.*
  INTO v_existing_request
  FROM private.admin_credit_import_requests AS request
  WHERE request.admin_id = p_admin_id
    AND request.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_request.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used with different credit data'
        USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT
      (v_existing_request.result ->> 'work_id')::BIGINT,
      (v_existing_request.result ->> 'project_id')::BIGINT,
      (v_existing_request.result ->> 'voice_actor_id')::BIGINT,
      (v_existing_request.result ->> 'audit_log_id')::UUID,
      TRUE;
    RETURN;
  END IF;

  SELECT audit.*
  INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_admin_id
    AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_audit.entity_type = 'voice_actor'
       AND v_existing_audit.action = 'create'
       AND p_voice_actor_id IS NULL
       AND pg_catalog.lower(v_existing_audit.new_value ->> 'firstname')
         = pg_catalog.lower(pg_catalog.btrim(p_voice_actor_firstname))
       AND pg_catalog.lower(v_existing_audit.new_value ->> 'lastname')
         = pg_catalog.lower(pg_catalog.btrim(p_voice_actor_lastname)) THEN
      -- Before this RPC existed, process-credits used the credit request ID
      -- for controlled actor creation. Resume that request without creating
      -- another actor, then record the completed work under its own audit ID.
      v_legacy_voice_actor_id := v_existing_audit.entity_id::BIGINT;
    ELSE
      RAISE EXCEPTION 'Request id was already used for a different operation'
        USING ERRCODE = '23505';
    END IF;
  END IF;

  v_work_request_id := pg_catalog.md5(
    'admin-credit-import-work:' || p_admin_id::TEXT || ':' || p_request_id::TEXT
  )::UUID;
  v_project_request_id := pg_catalog.md5(
    'admin-credit-import-project:' || p_admin_id::TEXT || ':' || p_request_id::TEXT
  )::UUID;
  SELECT project.project_id
  INTO v_project_id
  FROM public.find_or_create_dubbing_project(
    p_admin_id, NULL, v_project_request_id,
    p_content_id, p_content_type, p_language
  ) AS project;

  IF v_legacy_voice_actor_id IS NOT NULL THEN
    v_voice_actor_id := v_legacy_voice_actor_id;
  ELSIF p_voice_actor_id IS NOT NULL THEN
    SELECT actor.id
    INTO v_voice_actor_id
    FROM public.voice_actors AS actor
    WHERE actor.id = p_voice_actor_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected voice actor does not exist'
        USING ERRCODE = '23503';
    END IF;
  ELSE
    v_voice_actor_firstname := pg_catalog.btrim(p_voice_actor_firstname);
    v_voice_actor_lastname := pg_catalog.btrim(p_voice_actor_lastname);
    IF pg_catalog.length(v_voice_actor_firstname) NOT BETWEEN 1 AND 120
       OR pg_catalog.length(v_voice_actor_lastname) NOT BETWEEN 1 AND 120 THEN
      RAISE EXCEPTION 'Voice actor first and last names are required'
        USING ERRCODE = '22023';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'admin-credit-import-voice-actor:' ||
          pg_catalog.lower(v_voice_actor_firstname) || E'\x1f' ||
          pg_catalog.lower(v_voice_actor_lastname),
        0
      )
    );

    SELECT actor.id
    INTO v_voice_actor_id
    FROM public.voice_actors AS actor
    WHERE pg_catalog.lower(actor.firstname) = pg_catalog.lower(v_voice_actor_firstname)
      AND pg_catalog.lower(actor.lastname) = pg_catalog.lower(v_voice_actor_lastname)
    ORDER BY (
      actor.firstname = v_voice_actor_firstname
      AND actor.lastname = v_voice_actor_lastname
    ) DESC, actor.id
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
      v_voice_actor_request_id := pg_catalog.md5(
        'admin-credit-import-voice-actor:' || p_admin_id::TEXT || ':' || p_request_id::TEXT
      )::UUID;
      BEGIN
        v_voice_actor_result := public.controlled_save_metadata(
          p_admin_id,
          'voice_actor',
          pg_catalog.jsonb_build_object(
            'firstname', v_voice_actor_firstname,
            'lastname', v_voice_actor_lastname
          ),
          v_voice_actor_request_id
        );
      EXCEPTION WHEN unique_violation THEN
        -- A legacy metadata writer may not use this importer lock. Reuse the
        -- actor it inserted if the exact or case-folded name now exists.
        SELECT actor.id
        INTO v_voice_actor_id
        FROM public.voice_actors AS actor
        WHERE pg_catalog.lower(actor.firstname) = pg_catalog.lower(v_voice_actor_firstname)
          AND pg_catalog.lower(actor.lastname) = pg_catalog.lower(v_voice_actor_lastname)
        ORDER BY (
          actor.firstname = v_voice_actor_firstname
          AND actor.lastname = v_voice_actor_lastname
        ) DESC, actor.id
        LIMIT 1
        FOR UPDATE;
        IF NOT FOUND THEN
          RAISE;
        END IF;
      END;

      IF v_voice_actor_id IS NULL THEN
        v_voice_actor_id := (v_voice_actor_result #>> '{record,id}')::BIGINT;
      END IF;
      IF v_voice_actor_id IS NULL THEN
        RAISE EXCEPTION 'Metadata creation returned an invalid voice actor'
          USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  v_role_identity := public.work_role_identity_key(
    NULL::BIGINT, p_character_name
  );
  IF v_role_identity IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        pg_catalog.jsonb_build_array(
          v_project_id, p_work_actor_id, v_voice_actor_id, v_role_identity
        )::TEXT,
        0
      )
    );

    SELECT pg_catalog.count(*)
    INTO v_role_match_count
    FROM public.work AS work
    WHERE work.dubbing_project_id = v_project_id
      AND work.actor_id IS NOT DISTINCT FROM p_work_actor_id
      AND work.voice_actor_id = v_voice_actor_id
      AND work.game_character_id IS NULL
      AND public.work_role_identity_key(NULL::BIGINT, public.saved_credit_character_name(work))
        = v_role_identity;
    IF v_role_match_count > 1 THEN
      RAISE EXCEPTION 'Multiple work records match this credit role'
        USING ERRCODE = '55000';
    END IF;
  ELSE
    v_role_match_count := 0;
  END IF;

  PERFORM pg_catalog.set_config(
    'app.controlled_voice_actor_work_mutation', 'true', TRUE
  );
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_admin_id::TEXT, TRUE);

  IF v_role_match_count = 1 THEN
    SELECT work.*
    INTO v_work_before
    FROM public.work AS work
    WHERE work.dubbing_project_id = v_project_id
      AND work.actor_id IS NOT DISTINCT FROM p_work_actor_id
      AND work.voice_actor_id = v_voice_actor_id
      AND work.game_character_id IS NULL
      AND public.work_role_identity_key(NULL::BIGINT, public.saved_credit_character_name(work))
        = v_role_identity
    FOR UPDATE;

    UPDATE public.work AS work
    SET performance = 'dialogues',
        status = 'validated',
        character_label_id = private.resolve_work_character_label(v_project_id, p_character_name)
    WHERE work.id = v_work_before.id
    RETURNING work.* INTO v_work;
    v_action := 'update';
  ELSE
    INSERT INTO public.work (
      dubbing_project_id, actor_id, voice_actor_id,
      character_label_id, performance, status
    ) VALUES (
      v_project_id, p_work_actor_id, v_voice_actor_id,
      private.resolve_work_character_label(v_project_id, p_character_name), 'dialogues', 'validated'
    )
    RETURNING * INTO v_work;
    v_action := 'create';
  END IF;

  v_audit_id := public.audit_voice_actor_work_mutation(
    p_admin_id,
    v_work_request_id,
    v_fingerprint,
    v_work.id,
    v_action,
    CASE WHEN v_action = 'create' THEN 'null'::JSONB
      ELSE public.work_credit_json(v_work_before) END,
    public.work_credit_json(v_work),
    pg_catalog.jsonb_build_object(
      'import_source', 'process_credits',
      'dubbing_project_id', v_project_id,
      'voice_actor_id', v_voice_actor_id,
      'work_actor_id', p_work_actor_id,
      'role_identity', v_role_identity
    )
  );

  v_result := pg_catalog.jsonb_build_object(
    'work_id', v_work.id,
    'project_id', v_project_id,
    'voice_actor_id', v_voice_actor_id,
    'audit_log_id', v_audit_id
  );
  INSERT INTO private.admin_credit_import_requests (
    admin_id, request_id, request_fingerprint, result
  ) VALUES (
    p_admin_id, p_request_id, v_fingerprint, v_result
  );

  RETURN QUERY SELECT v_work.id, v_project_id, v_voice_actor_id, v_audit_id, FALSE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_dubbing_project_editor(p_actor_id uuid, p_request_id uuid, p_project_id bigint, p_expected_updated_at timestamp without time zone, p_project jsonb, p_crew jsonb, p_cast jsonb)
 RETURNS TABLE(project_id bigint, updated_at timestamp without time zone, audit_log_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor_metadata JSONB;
  v_project public.dubbing_projects%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_work public.work%ROWTYPE;
  v_crew public.dubbing_project_crew%ROWTYPE;
  v_media_type TEXT;
  v_content_id BIGINT;
  v_media_id BIGINT;
  v_studio_id BIGINT;
  v_language TEXT;
  v_status TEXT;
  v_managed_jobs BIGINT[];
  v_job_id BIGINT;
  v_person_id BIGINT;
  v_has_person BOOLEAN;
  v_before JSONB;
  v_after JSONB;
  v_before_project JSONB;
  v_before_crew JSONB;
  v_before_cast JSONB;
  v_removed_votes JSONB := '[]'::JSONB;
  v_after_crew JSONB;
  v_after_cast JSONB;
  v_fingerprint TEXT;
  v_audit_id UUID;
  v_updated_at TIMESTAMP WITHOUT TIME ZONE;
  v_expected_work_updated_at TIMESTAMPTZ;
  v_expected_work JSONB;
  v_item JSONB;
  v_key TEXT;
  v_lock_key BIGINT;
BEGIN
  IF p_actor_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'An authenticated administrator and request id are required'
      USING ERRCODE = '28000';
  END IF;

  SELECT users.raw_app_meta_data
  INTO v_actor_metadata
  FROM auth.users AS users
  WHERE users.id = p_actor_id;

  IF NOT FOUND OR COALESCE(v_actor_metadata ->> 'role', '') <> 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can save dubbing projects'
      USING ERRCODE = '42501';
  END IF;

  IF p_project IS NULL OR jsonb_typeof(p_project) IS DISTINCT FROM 'object'
     OR p_project = '{}'::JSONB
     OR EXISTS (
       SELECT 1 FROM jsonb_object_keys(p_project) AS field_name(name)
       WHERE field_name.name <> ALL (ARRAY[
         'content_id', 'content_type', 'language', 'studio_id', 'status'
       ]::TEXT[])
     ) THEN
    RAISE EXCEPTION 'Project contains an unknown or protected field'
      USING ERRCODE = '22023';
  END IF;

  IF NOT (p_project ?& ARRAY['content_id', 'content_type', 'language', 'studio_id', 'status']::TEXT[])
     OR jsonb_typeof(p_project -> 'content_id') IS DISTINCT FROM 'number'
     OR (p_project ->> 'content_id') !~ '^-?[1-9][0-9]{0,17}$'
     OR jsonb_typeof(p_project -> 'content_type') IS DISTINCT FROM 'string'
     OR p_project ->> 'content_type' <> ALL (ARRAY[
       'movie', 'tv', 'video_game', 'audiobook', 'podcast', 'advertisement', 'toy'
     ]::TEXT[])
     OR ((p_project ->> 'content_id')::BIGINT < 0
       AND p_project ->> 'content_type' NOT IN ('advertisement', 'toy'))
     OR jsonb_typeof(p_project -> 'language') IS DISTINCT FROM 'string'
     OR NOT public.is_valid_dubbing_language(p_project ->> 'language')
     OR jsonb_typeof(p_project -> 'status') IS DISTINCT FROM 'string'
     OR p_project ->> 'status' <> ALL (ARRAY['validated', 'pending', 'draft']::TEXT[])
     OR (p_project -> 'studio_id' <> 'null'::JSONB AND (
       jsonb_typeof(p_project -> 'studio_id') IS DISTINCT FROM 'number'
       OR (p_project ->> 'studio_id') !~ '^[1-9][0-9]{0,17}$'
     )) THEN
    RAISE EXCEPTION 'Project fields or references are invalid'
      USING ERRCODE = '22023';
  END IF;

  v_content_id := (p_project ->> 'content_id')::BIGINT;
  v_media_type := p_project ->> 'content_type';
  v_language := p_project ->> 'language';
  v_status := p_project ->> 'status';
  v_studio_id := CASE WHEN p_project -> 'studio_id' = 'null'::JSONB
    THEN NULL ELSE (p_project ->> 'studio_id')::BIGINT END;

  IF v_studio_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.studios AS studio WHERE studio.id = v_studio_id
  ) THEN
    RAISE EXCEPTION 'Selected studio does not exist' USING ERRCODE = '23503';
  END IF;

  IF jsonb_typeof(p_crew) IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_cast) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Crew and cast must be arrays within the supported size limits'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_crew) > 100 OR jsonb_array_length(p_cast) > 1000 THEN
    RAISE EXCEPTION 'Crew and cast must be arrays within the supported size limits'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_crew) AS item(value)
    WHERE jsonb_typeof(item.value) IS DISTINCT FROM 'object'
       OR EXISTS (
         SELECT 1 FROM jsonb_object_keys(item.value) AS field_name(name)
         WHERE field_name.name <> ALL (ARRAY['job_id', 'person_id']::TEXT[])
       )
       OR NOT (item.value ?& ARRAY['job_id', 'person_id']::TEXT[])
       OR jsonb_typeof(item.value -> 'job_id') IS DISTINCT FROM 'number'
       OR (item.value ->> 'job_id') !~ '^[1-9][0-9]{0,17}$'
       OR jsonb_typeof(item.value -> 'person_id') IS DISTINCT FROM 'number'
       OR (item.value ->> 'person_id') !~ '^[1-9][0-9]{0,17}$'
  ) OR EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_crew) AS crew(job_id BIGINT, person_id BIGINT)
    GROUP BY crew.job_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Crew contains an invalid or duplicate job assignment'
      USING ERRCODE = '22023';
  END IF;

  v_managed_jobs := CASE WHEN v_media_type IN ('movie', 'tv', 'video_game')
    THEN ARRAY[1, 2, 3, 4, 5, 6, 7]::BIGINT[]
    ELSE ARRAY[1, 3, 5]::BIGINT[] END;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_crew) AS crew(job_id BIGINT, person_id BIGINT)
    LEFT JOIN public.jobs AS job ON job.id = crew.job_id
    LEFT JOIN public.voice_actors AS person ON person.id = crew.person_id
    WHERE crew.job_id <> ALL (v_managed_jobs)
       OR job.id IS NULL
       OR person.id IS NULL
  ) THEN
    RAISE EXCEPTION 'A selected crew member or job does not exist or is not editable in this media editor'
      USING ERRCODE = '23503';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_cast) AS item(value)
    WHERE jsonb_typeof(item.value) IS DISTINCT FROM 'object'
       OR EXISTS (
         SELECT 1 FROM jsonb_object_keys(item.value) AS field_name(name)
         WHERE field_name.name <> ALL (ARRAY[
           'id', 'expected_updated_at', 'expected', 'actor_id', 'character_name',
           'game_character_id', 'movie_character_id', 'show_character_id', 'voice_actor_id', 'performance', 'note', 'status', 'remove'
         ]::TEXT[])
       )
       OR (item.value ? 'remove' AND (
         v_media_type <> 'video_game'
         OR p_project_id IS NULL
         OR item.value -> 'remove' IS DISTINCT FROM 'true'::JSONB
         OR NOT (item.value ? 'id')
         OR item.value - ARRAY['id', 'expected_updated_at', 'expected', 'remove']::TEXT[] <> '{}'::JSONB
       ))
       OR (item.value ? 'id' AND (
         jsonb_typeof(item.value -> 'id') IS DISTINCT FROM 'number'
         OR (item.value ->> 'id') !~ '^[1-9][0-9]{0,17}$'
         OR NOT (item.value ? 'expected_updated_at')
         OR NOT (item.value ? 'expected')
       ))
       OR (item.value ? 'expected' AND (
         jsonb_typeof(item.value -> 'expected') IS DISTINCT FROM 'object'
         OR NOT ((item.value -> 'expected') ?& ARRAY[
           'actor_id', 'character_name', 'voice_actor_id',
           'performance', 'note', 'status'
         ]::TEXT[])
         OR EXISTS (
           SELECT 1 FROM jsonb_object_keys(item.value -> 'expected') AS expected_field(name)
           WHERE expected_field.name <> ALL (ARRAY[
             'actor_id', 'character_name', 'game_character_id', 'movie_character_id', 'show_character_id',
             'voice_actor_id', 'performance', 'note', 'status'
           ]::TEXT[])
         )
         OR jsonb_typeof(item.value -> 'expected' -> 'actor_id') NOT IN ('number', 'null')
         OR jsonb_typeof(item.value -> 'expected' -> 'voice_actor_id') NOT IN ('number', 'null')
         OR jsonb_typeof(item.value -> 'expected' -> 'character_name') NOT IN ('string', 'null')
         OR jsonb_typeof(item.value -> 'expected' -> 'performance') NOT IN ('string', 'null')
         OR jsonb_typeof(item.value -> 'expected' -> 'note') NOT IN ('string', 'null')
         OR jsonb_typeof(item.value -> 'expected' -> 'status') NOT IN ('string', 'null')
         OR ((item.value -> 'expected') ? 'game_character_id' AND
           jsonb_typeof(item.value -> 'expected' -> 'game_character_id') NOT IN ('string', 'null'))
         OR ((item.value -> 'expected' ->> 'game_character_id') IS NOT NULL AND
           (item.value -> 'expected' ->> 'game_character_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
         OR ((item.value -> 'expected') ? 'movie_character_id' AND
           jsonb_typeof(item.value -> 'expected' -> 'movie_character_id') NOT IN ('string', 'null'))
         OR ((item.value -> 'expected' ->> 'movie_character_id') IS NOT NULL AND
           (item.value -> 'expected' ->> 'movie_character_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
         OR ((item.value -> 'expected') ? 'show_character_id' AND
           jsonb_typeof(item.value -> 'expected' -> 'show_character_id') NOT IN ('string', 'null'))
         OR ((item.value -> 'expected' ->> 'show_character_id') IS NOT NULL AND
           (item.value -> 'expected' ->> 'show_character_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
       ))
       OR (NOT (item.value ? 'id') AND (item.value ? 'expected' OR item.value ? 'expected_updated_at'))
       OR (item.value ? 'expected_updated_at' AND
         jsonb_typeof(item.value -> 'expected_updated_at') NOT IN ('string', 'null'))
       OR (item.value ? 'actor_id' AND item.value -> 'actor_id' <> 'null'::JSONB AND (
         jsonb_typeof(item.value -> 'actor_id') IS DISTINCT FROM 'number'
         OR (item.value ->> 'actor_id') !~ '^[1-9][0-9]{0,17}$'
       ))
       OR (item.value ? 'game_character_id' AND item.value -> 'game_character_id' <> 'null'::JSONB AND (
         jsonb_typeof(item.value -> 'game_character_id') IS DISTINCT FROM 'string'
         OR (item.value ->> 'game_character_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       ))
       OR (item.value ? 'movie_character_id' AND item.value -> 'movie_character_id' <> 'null'::JSONB AND (
         jsonb_typeof(item.value -> 'movie_character_id') IS DISTINCT FROM 'string'
         OR (item.value ->> 'movie_character_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       ))
       OR (item.value ? 'show_character_id' AND item.value -> 'show_character_id' <> 'null'::JSONB AND (
         jsonb_typeof(item.value -> 'show_character_id') IS DISTINCT FROM 'string'
         OR (item.value ->> 'show_character_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       ))
       OR (item.value ? 'voice_actor_id' AND item.value -> 'voice_actor_id' <> 'null'::JSONB AND (
         jsonb_typeof(item.value -> 'voice_actor_id') IS DISTINCT FROM 'number'
         OR (item.value ->> 'voice_actor_id') !~ '^[1-9][0-9]{0,17}$'
       ))
       OR (item.value ? 'character_name' AND jsonb_typeof(item.value -> 'character_name') NOT IN ('string', 'null'))
       OR (item.value ? 'performance' AND jsonb_typeof(item.value -> 'performance') NOT IN ('string', 'null'))
       OR (item.value ? 'note' AND jsonb_typeof(item.value -> 'note') NOT IN ('string', 'null'))
       OR length(COALESCE(item.value ->> 'character_name', '')) > 500
       OR length(COALESCE(item.value ->> 'performance', '')) > 100
       OR length(COALESCE(item.value ->> 'note', '')) > 10000
  ) OR EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_cast) AS cast_row(id BIGINT)
    WHERE cast_row.id IS NOT NULL
    GROUP BY cast_row.id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cast contains invalid fields or duplicate work ids'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_cast) AS item(value)
    WHERE item.value ? 'game_character_id'
      AND item.value -> 'game_character_id' <> 'null'::JSONB
      AND v_media_type <> 'video_game'
  ) THEN
    RAISE EXCEPTION 'Local game characters can only be assigned to video games'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_cast) AS item(value)
    LEFT JOIN public.game_characters AS character
      ON character.id = (item.value ->> 'game_character_id')::UUID
     AND character.media_id = private.find_media_id('video_game', v_content_id)
    WHERE item.value ? 'game_character_id'
      AND item.value -> 'game_character_id' <> 'null'::JSONB
      AND character.id IS NULL
  ) THEN
    RAISE EXCEPTION 'A selected local character does not belong to this game'
      USING ERRCODE = '23503';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_cast) AS item(value)
    WHERE item.value ? 'movie_character_id'
      AND item.value -> 'movie_character_id' <> 'null'::JSONB
      AND (v_media_type <> 'movie'
        OR (item.value ? 'game_character_id' AND item.value -> 'game_character_id' <> 'null'::JSONB)
        OR (item.value ? 'show_character_id' AND item.value -> 'show_character_id' <> 'null'::JSONB))
  ) THEN
    RAISE EXCEPTION 'Movie characters can only be assigned to movies, and not together with another role'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_cast) AS item(value)
    WHERE item.value ? 'show_character_id'
      AND item.value -> 'show_character_id' <> 'null'::JSONB
      AND (v_media_type <> 'tv'
        OR (item.value ? 'game_character_id' AND item.value -> 'game_character_id' <> 'null'::JSONB))
  ) THEN
    RAISE EXCEPTION 'Show characters can only be assigned to shows, and not together with another role'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_cast) AS item(value)
    LEFT JOIN public.show_characters AS show_character
      ON show_character.id = (item.value ->> 'show_character_id')::UUID
     AND show_character.media_id = private.find_media_id('tv', v_content_id)
    WHERE item.value ? 'show_character_id'
      AND item.value -> 'show_character_id' <> 'null'::JSONB
      AND show_character.id IS NULL
  ) THEN
    RAISE EXCEPTION 'A selected show character does not belong to this show'
      USING ERRCODE = '23503';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_cast) AS item(value)
    LEFT JOIN public.movie_characters AS movie_character
      ON movie_character.id = (item.value ->> 'movie_character_id')::UUID
     AND movie_character.media_id = private.find_media_id('movie', v_content_id)
    WHERE item.value ? 'movie_character_id'
      AND item.value -> 'movie_character_id' <> 'null'::JSONB
      AND movie_character.id IS NULL
  ) THEN
    RAISE EXCEPTION 'A selected movie character does not belong to this movie'
      USING ERRCODE = '23503';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_cast) AS item(value)
    LEFT JOIN public.voice_actors AS voice_actor
      ON voice_actor.id = CASE WHEN item.value -> 'voice_actor_id' = 'null'::JSONB
        THEN NULL ELSE NULLIF(item.value ->> 'voice_actor_id', '')::BIGINT END
    WHERE item.value ? 'voice_actor_id'
      AND item.value -> 'voice_actor_id' <> 'null'::JSONB
      AND voice_actor.id IS NULL
  ) THEN
    RAISE EXCEPTION 'A selected voice actor does not exist' USING ERRCODE = '23503';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );
  v_fingerprint := md5(jsonb_build_object(
    'project_id', p_project_id,
    'expected_updated_at', p_expected_updated_at,
    'project', p_project,
    'crew', p_crew,
    'cast', p_cast
  )::TEXT);

  SELECT audit.* INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id
    AND audit.request_id = p_request_id;

  IF FOUND THEN
    IF v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used with different project data'
        USING ERRCODE = '23505';
    END IF;
    SELECT project.* INTO v_project
    FROM public.dubbing_projects AS project
    WHERE project.id = v_existing_audit.entity_id::BIGINT
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The project changed after this save; reload before retrying'
        USING ERRCODE = '55000';
    END IF;
    PERFORM 1
    FROM public.dubbing_project_crew AS crew
    WHERE crew.dubbing_project_id = v_project.id
    ORDER BY crew.id
    FOR UPDATE;
    PERFORM 1
    FROM public.work AS work
    WHERE work.dubbing_project_id = v_project.id
    ORDER BY work.id
    FOR UPDATE;
    SELECT COALESCE(jsonb_agg(to_jsonb(crew_row) ORDER BY crew_row.id), '[]'::JSONB)
    INTO v_after_crew
    FROM public.dubbing_project_crew AS crew_row
    WHERE crew_row.dubbing_project_id = v_project.id;
    SELECT COALESCE(jsonb_agg(public.work_credit_json(work_row) ORDER BY work_row.id), '[]'::JSONB)
    INTO v_after_cast
    FROM public.work AS work_row
    WHERE work_row.dubbing_project_id = v_project.id;
    IF v_project.updated_at IS DISTINCT FROM
         (v_existing_audit.new_value -> 'project' ->> 'updated_at')::TIMESTAMP WITHOUT TIME ZONE
       OR to_jsonb(v_project) IS DISTINCT FROM v_existing_audit.new_value -> 'project'
       OR v_after_crew IS DISTINCT FROM v_existing_audit.new_value -> 'crew'
       OR v_after_cast IS DISTINCT FROM (
         -- Snapshots stored before the legacy columns were dropped still carry them.
         SELECT COALESCE(jsonb_agg(entry.value - 'character_id' - 'suggestions' - 'source_id' - 'highlight' ORDER BY entry.position), '[]'::JSONB)
         FROM jsonb_array_elements(
           CASE WHEN jsonb_typeof(v_existing_audit.new_value -> 'cast') = 'array'
             THEN v_existing_audit.new_value -> 'cast' ELSE '[]'::JSONB END
         ) WITH ORDINALITY AS entry(value, position)
       ) THEN
      RAISE EXCEPTION 'The project changed after this save; reload before retrying'
        USING ERRCODE = '55000';
    END IF;
    RETURN QUERY SELECT v_project.id, v_project.updated_at, v_existing_audit.id, TRUE;
    RETURN;
  END IF;

  IF p_project_id IS NULL THEN
    IF p_expected_updated_at IS NOT NULL THEN
      RAISE EXCEPTION 'New projects cannot have an expected update timestamp'
        USING ERRCODE = '22023';
    END IF;
    IF v_media_type IN ('advertisement', 'toy') AND NOT EXISTS (
      SELECT 1 FROM public.dubbing_projects AS internal_project
      WHERE internal_project.media_id = private.find_media_id(v_media_type, v_content_id)
    ) THEN
      RAISE EXCEPTION 'Internal media must be created before adding a language project'
        USING ERRCODE = '23503';
    END IF;
    v_media_id := private.resolve_media(v_media_type, v_content_id);
    INSERT INTO public.dubbing_projects (
      media_id, language, studio_id, status
    ) VALUES (
      v_media_id, v_language, v_studio_id, v_status
    ) RETURNING * INTO v_project;
    v_before_project := NULL;
  ELSE
    SELECT project.* INTO v_project
    FROM public.dubbing_projects AS project
    WHERE project.id = p_project_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Dubbing project does not exist' USING ERRCODE = '55000';
    END IF;
    IF v_project.updated_at IS DISTINCT FROM p_expected_updated_at THEN
      RAISE EXCEPTION 'The project changed since it was loaded; reload before saving'
        USING ERRCODE = '55000';
    END IF;
    IF v_project.media_id IS DISTINCT FROM private.find_media_id(v_media_type, v_content_id) THEN
      RAISE EXCEPTION 'A project cannot be moved to a different content record'
        USING ERRCODE = '22023';
    END IF;
    v_before_project := to_jsonb(v_project);
    UPDATE public.dubbing_projects AS project
    SET language = v_language,
        studio_id = v_studio_id,
        status = v_status
    WHERE project.id = p_project_id
    RETURNING * INTO v_project;
  END IF;

  PERFORM 1
  FROM public.dubbing_project_crew AS crew
  WHERE crew.dubbing_project_id = v_project.id
  ORDER BY crew.id
  FOR UPDATE;

  -- The duplicate-work merge RPC takes role advisory locks before row locks.
  -- Take the same locks in a stable order before locking cast rows so the two
  -- operations cannot form a row-lock/advisory-lock cycle.
  FOR v_lock_key IN
    SELECT lock_keys.lock_key
    FROM (
      SELECT DISTINCT identity_locks.lock_key
      FROM (
        SELECT pg_catalog.hashtextextended(
          pg_catalog.jsonb_build_array(
            work.dubbing_project_id,
            work.actor_id,
            work.voice_actor_id,
            public.work_credit_role_key(work.game_character_id, work.movie_character_id, work.show_character_id, public.saved_credit_character_name(work)
            )
          )::TEXT,
          0
        ) AS lock_key
        FROM public.work AS work
        WHERE work.dubbing_project_id = v_project.id
          AND public.work_credit_role_key(work.game_character_id, work.movie_character_id, work.show_character_id, public.saved_credit_character_name(work)
          ) IS NOT NULL

        UNION

        SELECT pg_catalog.hashtextextended(
          pg_catalog.jsonb_build_array(
            v_project.id,
            CASE WHEN item.value ? 'actor_id'
              THEN CASE WHEN item.value -> 'actor_id' = 'null'::JSONB
                THEN NULL ELSE (item.value ->> 'actor_id')::BIGINT END
              ELSE existing.actor_id END,
            CASE WHEN item.value ? 'voice_actor_id'
              THEN CASE WHEN item.value -> 'voice_actor_id' = 'null'::JSONB
                THEN NULL ELSE (item.value ->> 'voice_actor_id')::BIGINT END
              ELSE existing.voice_actor_id END,
            public.work_credit_role_key(
              CASE WHEN item.value ? 'game_character_id'
                THEN CASE WHEN item.value -> 'game_character_id' = 'null'::JSONB
                  THEN NULL ELSE (item.value ->> 'game_character_id')::UUID END
                ELSE existing.game_character_id END,
              CASE WHEN item.value ? 'movie_character_id'
                THEN CASE WHEN item.value -> 'movie_character_id' = 'null'::JSONB
                  THEN NULL ELSE (item.value ->> 'movie_character_id')::UUID END
                ELSE existing.movie_character_id END,
              CASE WHEN item.value ? 'show_character_id'
                THEN CASE WHEN item.value -> 'show_character_id' = 'null'::JSONB
                  THEN NULL ELSE (item.value ->> 'show_character_id')::UUID END
                ELSE existing.show_character_id END,
              CASE WHEN item.value ? 'character_name'
                THEN item.value ->> 'character_name'
                ELSE public.saved_credit_character_name(existing) END
            )
          )::TEXT,
          0
        ) AS lock_key
        FROM jsonb_array_elements(p_cast) AS item(value)
        LEFT JOIN public.work AS existing
          ON existing.id = CASE WHEN item.value ? 'id'
            THEN (item.value ->> 'id')::BIGINT ELSE NULL END
         AND existing.dubbing_project_id = v_project.id
        WHERE public.work_credit_role_key(
          CASE WHEN item.value ? 'game_character_id'
            THEN CASE WHEN item.value -> 'game_character_id' = 'null'::JSONB
              THEN NULL ELSE (item.value ->> 'game_character_id')::UUID END
            ELSE existing.game_character_id END,
          CASE WHEN item.value ? 'movie_character_id'
            THEN CASE WHEN item.value -> 'movie_character_id' = 'null'::JSONB
              THEN NULL ELSE (item.value ->> 'movie_character_id')::UUID END
            ELSE existing.movie_character_id END,
          CASE WHEN item.value ? 'show_character_id'
            THEN CASE WHEN item.value -> 'show_character_id' = 'null'::JSONB
              THEN NULL ELSE (item.value ->> 'show_character_id')::UUID END
            ELSE existing.show_character_id END,
          CASE WHEN item.value ? 'character_name'
            THEN item.value ->> 'character_name'
            ELSE public.saved_credit_character_name(existing) END
        ) IS NOT NULL
      ) AS identity_locks
    ) AS lock_keys
    ORDER BY lock_keys.lock_key
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_key);
  END LOOP;

  PERFORM 1
  FROM public.work AS work
  WHERE work.dubbing_project_id = v_project.id
  ORDER BY work.id
  FOR UPDATE;

  SELECT COALESCE(jsonb_agg(to_jsonb(crew_row) ORDER BY crew_row.id), '[]'::JSONB)
  INTO v_before_crew
  FROM public.dubbing_project_crew AS crew_row
  WHERE crew_row.dubbing_project_id = v_project.id;
  SELECT COALESCE(jsonb_agg(public.work_credit_json(work_row) ORDER BY work_row.id), '[]'::JSONB)
  INTO v_before_cast
  FROM public.work AS work_row
  WHERE work_row.dubbing_project_id = v_project.id;

  IF EXISTS (
    SELECT 1
    FROM public.dubbing_project_crew AS existing
    WHERE existing.dubbing_project_id = v_project.id
      AND existing.job_id = ANY (v_managed_jobs)
    GROUP BY existing.job_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'This editor cannot represent multiple crew members for the same job; resolve the crew rows before saving'
      USING ERRCODE = '55000';
  END IF;

  FOREACH v_job_id IN ARRAY v_managed_jobs LOOP
    SELECT crew.* INTO v_crew
    FROM public.dubbing_project_crew AS crew
    WHERE crew.dubbing_project_id = v_project.id
      AND crew.job_id = v_job_id
    FOR UPDATE;
    v_has_person := FOUND;

    SELECT assignment.person_id INTO v_person_id
    FROM jsonb_to_recordset(p_crew) AS assignment(job_id BIGINT, person_id BIGINT)
    WHERE assignment.job_id = v_job_id;
    IF FOUND THEN
      IF v_has_person THEN
        IF v_crew.person_id IS DISTINCT FROM v_person_id THEN
          UPDATE public.dubbing_project_crew AS crew
          SET person_id = v_person_id
          WHERE crew.id = v_crew.id;
        END IF;
      ELSE
        INSERT INTO public.dubbing_project_crew(dubbing_project_id, job_id, person_id)
        VALUES (v_project.id, v_job_id, v_person_id);
      END IF;
    ELSIF v_has_person THEN
      DELETE FROM public.dubbing_project_crew AS crew WHERE crew.id = v_crew.id;
    END IF;
  END LOOP;

  -- Remove rows first so the same save can add a replacement for a removed role.
  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_cast) WITH ORDINALITY AS cast_item(value, position)
    ORDER BY (value ? 'remove') DESC, position
  LOOP
    IF v_item ? 'id' THEN
      SELECT work.* INTO v_work
      FROM public.work AS work
      WHERE work.id = (v_item ->> 'id')::BIGINT
        AND work.dubbing_project_id = v_project.id
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Work id % is stale or does not belong to this project', v_item ->> 'id'
          USING ERRCODE = '55000';
      END IF;
      v_expected_work_updated_at := CASE WHEN v_item -> 'expected_updated_at' = 'null'::JSONB
        THEN NULL ELSE (v_item ->> 'expected_updated_at')::TIMESTAMPTZ END;
      v_expected_work := v_item -> 'expected';
      IF v_work.updated_at IS DISTINCT FROM v_expected_work_updated_at THEN
        RAISE EXCEPTION 'Work id % changed since it was loaded; reload before saving', v_work.id
          USING ERRCODE = '55000';
      END IF;
      IF v_work.actor_id IS DISTINCT FROM (CASE WHEN v_expected_work -> 'actor_id' = 'null'::JSONB
           THEN NULL ELSE (v_expected_work ->> 'actor_id')::BIGINT END)
         OR v_work.game_character_id IS DISTINCT FROM (CASE
           WHEN v_expected_work ? 'game_character_id' AND v_expected_work -> 'game_character_id' <> 'null'::JSONB
             THEN (v_expected_work ->> 'game_character_id')::UUID ELSE NULL END)
         OR (v_expected_work ? 'movie_character_id' AND v_work.movie_character_id IS DISTINCT FROM (CASE
           WHEN v_expected_work -> 'movie_character_id' <> 'null'::JSONB
             THEN (v_expected_work ->> 'movie_character_id')::UUID ELSE NULL END))
         OR (v_expected_work ? 'show_character_id' AND v_work.show_character_id IS DISTINCT FROM (CASE
           WHEN v_expected_work -> 'show_character_id' <> 'null'::JSONB
             THEN (v_expected_work ->> 'show_character_id')::UUID ELSE NULL END))
         OR public.saved_credit_character_name(v_work) IS DISTINCT FROM (CASE WHEN v_expected_work -> 'character_name' = 'null'::JSONB
           THEN NULL ELSE v_expected_work ->> 'character_name' END)
         OR v_work.voice_actor_id IS DISTINCT FROM (CASE WHEN v_expected_work -> 'voice_actor_id' = 'null'::JSONB
           THEN NULL ELSE (v_expected_work ->> 'voice_actor_id')::BIGINT END)
         OR v_work.performance IS DISTINCT FROM (CASE WHEN v_expected_work -> 'performance' = 'null'::JSONB
           THEN NULL ELSE v_expected_work ->> 'performance' END)
         OR v_work.note IS DISTINCT FROM (CASE WHEN v_expected_work -> 'note' = 'null'::JSONB
           THEN NULL ELSE v_expected_work ->> 'note' END)
         OR v_work.status IS DISTINCT FROM (CASE WHEN v_expected_work -> 'status' = 'null'::JSONB
           THEN NULL ELSE v_expected_work ->> 'status' END) THEN
        RAISE EXCEPTION 'Work id % changed since it was loaded; reload before saving', v_work.id
          USING ERRCODE = '55000';
      END IF;

      IF v_item ? 'remove' THEN
        WITH removed_votes AS (
          DELETE FROM public.votes AS vote WHERE vote.work_id = v_work.id
          RETURNING vote.*
        )
        SELECT v_removed_votes || COALESCE(jsonb_agg(to_jsonb(vote) ORDER BY vote.id), '[]'::JSONB)
        INTO v_removed_votes
        FROM removed_votes AS vote;
        DELETE FROM public.work AS work WHERE work.id = v_work.id;
        CONTINUE;
      END IF;

      UPDATE public.work AS work
      SET game_character_id = CASE WHEN v_item ? 'game_character_id'
            THEN CASE WHEN v_item -> 'game_character_id' = 'null'::JSONB THEN NULL ELSE (v_item ->> 'game_character_id')::UUID END
            ELSE work.game_character_id END,
          movie_character_id = CASE WHEN v_item ? 'movie_character_id'
            THEN CASE WHEN v_item -> 'movie_character_id' = 'null'::JSONB THEN NULL ELSE (v_item ->> 'movie_character_id')::UUID END
            ELSE work.movie_character_id END,
          show_character_id = CASE WHEN v_item ? 'show_character_id'
            THEN CASE WHEN v_item -> 'show_character_id' = 'null'::JSONB THEN NULL ELSE (v_item ->> 'show_character_id')::UUID END
            ELSE work.show_character_id END,
          actor_id = CASE WHEN v_item ? 'actor_id'
            THEN CASE WHEN v_item -> 'actor_id' = 'null'::JSONB THEN NULL ELSE (v_item ->> 'actor_id')::BIGINT END
            ELSE work.actor_id END,
          character_label_id = CASE WHEN v_item ? 'character_name'
            THEN private.resolve_work_character_label(v_project.id, v_item ->> 'character_name')
            ELSE work.character_label_id END,
          voice_actor_id = CASE WHEN v_item ? 'voice_actor_id'
            THEN CASE WHEN v_item -> 'voice_actor_id' = 'null'::JSONB THEN NULL ELSE (v_item ->> 'voice_actor_id')::BIGINT END
            ELSE work.voice_actor_id END,
          performance = CASE WHEN v_item ? 'performance' THEN v_item ->> 'performance' ELSE work.performance END,
          note = CASE WHEN v_item ? 'note' THEN v_item ->> 'note' ELSE work.note END,
          status = CASE WHEN v_media_type IN ('audiobook', 'podcast', 'advertisement', 'toy')
            THEN 'validated' ELSE work.status END,
          updated_at = clock_timestamp(),
          updated_by = p_actor_id
      WHERE work.id = v_work.id;
    ELSE
      INSERT INTO public.work (
        dubbing_project_id, game_character_id, movie_character_id, show_character_id, actor_id, character_label_id,
        voice_actor_id, performance, note, status, created_by
      ) VALUES (
        v_project.id,
        CASE WHEN v_item -> 'game_character_id' IS NULL OR v_item -> 'game_character_id' = 'null'::JSONB
          THEN NULL ELSE (v_item ->> 'game_character_id')::UUID END,
        CASE WHEN v_item -> 'movie_character_id' IS NULL OR v_item -> 'movie_character_id' = 'null'::JSONB
          THEN NULL ELSE (v_item ->> 'movie_character_id')::UUID END,
        CASE WHEN v_item -> 'show_character_id' IS NULL OR v_item -> 'show_character_id' = 'null'::JSONB
          THEN NULL ELSE (v_item ->> 'show_character_id')::UUID END,
        CASE WHEN v_item -> 'actor_id' IS NULL OR v_item -> 'actor_id' = 'null'::JSONB
          THEN NULL ELSE (v_item ->> 'actor_id')::BIGINT END,
        private.resolve_work_character_label(v_project.id, v_item ->> 'character_name'),
        CASE WHEN v_item -> 'voice_actor_id' IS NULL OR v_item -> 'voice_actor_id' = 'null'::JSONB
          THEN NULL ELSE (v_item ->> 'voice_actor_id')::BIGINT END,
        CASE WHEN v_item -> 'performance' IS NULL THEN 'dialogues' ELSE v_item ->> 'performance' END,
        CASE WHEN v_item -> 'note' IS NULL THEN NULL ELSE v_item ->> 'note' END,
        'validated',
        p_actor_id
      );
    END IF;
  END LOOP;

  IF p_project_id IS NOT NULL THEN
    UPDATE public.dubbing_projects AS project
    SET updated_at = clock_timestamp()
    WHERE project.id = v_project.id
    RETURNING project.updated_at INTO v_updated_at;
    SELECT project.* INTO v_project FROM public.dubbing_projects AS project WHERE project.id = v_project.id;
  ELSE
    v_updated_at := v_project.updated_at;
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(crew_row) ORDER BY crew_row.id), '[]'::JSONB)
  INTO v_after_crew
  FROM public.dubbing_project_crew AS crew_row
  WHERE crew_row.dubbing_project_id = v_project.id;
  SELECT COALESCE(jsonb_agg(public.work_credit_json(work_row) ORDER BY work_row.id), '[]'::JSONB)
  INTO v_after_cast
  FROM public.work AS work_row
  WHERE work_row.dubbing_project_id = v_project.id;

  v_before := jsonb_build_object(
    'project', v_before_project,
    'crew', v_before_crew,
    'cast', v_before_cast
  );
  v_after := jsonb_build_object(
    'project', to_jsonb(v_project),
    'crew', v_after_crew,
    'cast', v_after_cast
  );
  v_audit_id := pg_catalog.gen_random_uuid();

  INSERT INTO public.audit_logs (
    id, user_id, entity_type, entity_id, action,
    previous_value, new_value, changed_fields,
    request_id, request_fingerprint, metadata
  ) VALUES (
    v_audit_id, p_actor_id, 'dubbing_project', v_project.id::TEXT,
    CASE WHEN p_project_id IS NULL THEN 'create' ELSE 'update' END,
    v_before, v_after, ARRAY[]::TEXT[],
    p_request_id, v_fingerprint,
    jsonb_build_object(
      'source', 'save_dubbing_project_editor',
      'media_type', v_media_type,
      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    ) || CASE WHEN v_removed_votes <> '[]'::JSONB
      THEN jsonb_build_object('removed_cast_votes', v_removed_votes)
      ELSE '{}'::JSONB
    END
  );

  RETURN QUERY SELECT v_project.id, v_project.updated_at, v_audit_id, FALSE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_voice_actor_work_credit(p_user_id uuid, p_request_id uuid, p_work_id bigint, p_expected_updated_at timestamp with time zone, p_changes jsonb)
 RETURNS TABLE(work_id bigint, audit_log_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_work public.work%ROWTYPE;
  v_before public.work%ROWTYPE;
  v_verified BOOLEAN;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_fingerprint TEXT;
  v_audit_id UUID;
  v_media_id BIGINT;
  v_media_kind TEXT;
  v_performance TEXT;
  v_name TEXT;
  v_actor BIGINT;
  v_game_character UUID;
  v_movie_character UUID;
  v_show_character UUID;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL OR p_work_id IS NULL OR p_work_id <= 0
     OR p_changes IS NULL OR pg_catalog.jsonb_typeof(p_changes) <> 'object'
     OR p_changes = '{}'::JSONB
     OR EXISTS (
       SELECT 1 FROM pg_catalog.jsonb_object_keys(p_changes) AS change(key)
       WHERE change.key NOT IN ('performance', 'character_name', 'actor_id', 'game_character_id', 'movie_character_id', 'show_character_id')
     ) THEN
    RAISE EXCEPTION 'Voice actor work update fields are invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voice-work-request:' || p_user_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT work.* INTO v_work FROM public.work AS work WHERE work.id = p_work_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work not found' USING ERRCODE = 'P0002';
  END IF;
  v_verified := public.work_contribution_privilege(p_user_id, v_work.voice_actor_id);
  IF v_work.reviewed_status = 'accepted' AND NOT v_verified THEN
    RAISE EXCEPTION 'Verified credits can only be changed by trusted users' USING ERRCODE = '42501';
  END IF;

  v_performance := CASE WHEN p_changes ? 'performance' THEN p_changes ->> 'performance' ELSE v_work.performance END;
  v_name := CASE WHEN p_changes ? 'character_name' THEN p_changes ->> 'character_name' ELSE public.saved_credit_character_name(v_work) END;
  v_actor := CASE WHEN p_changes ? 'actor_id' THEN (p_changes ->> 'actor_id')::BIGINT ELSE v_work.actor_id END;
  v_game_character := CASE WHEN p_changes ? 'game_character_id'
    THEN (p_changes ->> 'game_character_id')::UUID ELSE v_work.game_character_id END;
  v_movie_character := CASE WHEN p_changes ? 'movie_character_id'
    THEN (p_changes ->> 'movie_character_id')::UUID ELSE v_work.movie_character_id END;
  v_show_character := CASE WHEN p_changes ? 'show_character_id'
    THEN (p_changes ->> 'show_character_id')::UUID ELSE v_work.show_character_id END;


  -- Only a supplied performance is validated: a credit that already has none can still be completed.
  IF (p_changes ? 'performance' AND (
       v_performance IS NULL
       OR v_performance NOT IN ('dialogues', 'chant', 'dialogues & chant', 'bruitages', 'narration', 'ambiances', 'voice')))
     OR (p_changes ? 'character_name' AND (
       v_name IS NULL OR length(pg_catalog.btrim(v_name)) = 0 OR length(v_name) > 300))
     OR (v_actor IS NOT NULL AND v_actor <= 0)
     OR (v_game_character IS NOT NULL AND v_actor IS NOT NULL)
     OR pg_catalog.num_nonnulls(v_game_character, v_movie_character, v_show_character) > 1 THEN
    RAISE EXCEPTION 'Voice actor work update fields are invalid' USING ERRCODE = '22023';
  END IF;

  SELECT project.media_id, media.kind INTO v_media_id, v_media_kind
  FROM public.dubbing_projects AS project
  JOIN public.media AS media ON media.id = project.media_id
  WHERE project.id = v_work.dubbing_project_id;
  IF (v_actor IS NOT NULL AND v_media_kind NOT IN ('movie', 'tv', 'video_game'))
     OR (v_game_character IS NOT NULL AND v_media_kind <> 'video_game')
     OR (v_movie_character IS NOT NULL AND v_media_kind <> 'movie')
     OR (v_show_character IS NOT NULL AND v_media_kind <> 'tv') THEN
    RAISE EXCEPTION 'Voice actor work update fields are invalid' USING ERRCODE = '22023';
  END IF;
  IF v_game_character IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.game_characters AS character
    WHERE character.id = v_game_character AND character.media_id = v_media_id
  ) THEN
    RAISE EXCEPTION 'Game character does not belong to this game' USING ERRCODE = '23503';
  END IF;
  IF v_movie_character IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.movie_characters AS character
    WHERE character.id = v_movie_character AND character.media_id = v_media_id
  ) THEN
    RAISE EXCEPTION 'Movie character does not belong to this movie' USING ERRCODE = '23503';
  END IF;
  IF v_show_character IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.show_characters AS character
    WHERE character.id = v_show_character AND character.media_id = v_media_id
  ) THEN
    RAISE EXCEPTION 'Show character does not belong to this show' USING ERRCODE = '23503';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'update_voice_actor_work_credit',
    'work_id', p_work_id,
    'expected_updated_at', p_expected_updated_at,
    'changes', p_changes
  )::TEXT);
  SELECT audit.* INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_user_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint
       OR v_existing_audit.entity_type <> 'work'
       OR v_existing_audit.action <> 'update' THEN
      RAISE EXCEPTION 'Request id was already used with different work data' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT p_work_id, v_existing_audit.id, TRUE;
    RETURN;
  END IF;

  IF v_work.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Work changed since it was loaded' USING ERRCODE = 'PT409';
  END IF;
  v_before := v_work;
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_user_id::TEXT, TRUE);
  PERFORM pg_catalog.set_config('app.controlled_voice_actor_work_mutation', 'true', TRUE);
  UPDATE public.work AS work
  SET performance = v_performance,
      character_label_id = CASE WHEN p_changes ? 'character_name'
        THEN private.resolve_work_character_label(v_work.dubbing_project_id, v_name)
        ELSE v_work.character_label_id END,
      actor_id = v_actor,
      game_character_id = v_game_character,
      movie_character_id = v_movie_character,
      show_character_id = v_show_character,
      updated_by = p_user_id
  WHERE work.id = p_work_id
  RETURNING work.* INTO v_work;

  v_audit_id := public.audit_voice_actor_work_mutation(
    p_user_id, p_request_id, v_fingerprint, v_work.id, 'update',
    public.work_credit_json(v_before), public.work_credit_json(v_work),
    pg_catalog.jsonb_build_object('voice_actor_id', v_work.voice_actor_id)
  );
  RETURN QUERY SELECT v_work.id, v_audit_id, FALSE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.audit_authenticated_work_writes()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor_id UUID;
  v_work_id BIGINT;
  v_before JSONB;
  v_after JSONB;
BEGIN
  -- Controlled server-side operations use the service role and write their
  -- own request-aware audits. This trigger covers direct browser-role writes
  -- retained for trusted administrators by the existing RLS policy.
  IF auth.jwt() ->> 'role' IS DISTINCT FROM 'authenticated' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_actor_id := auth.uid();
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated work writes require an actor'
      USING ERRCODE = '28000';
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_work_id := NEW.id;
    v_before := NULL;
    v_after := public.work_credit_json(NEW);
  ELSIF TG_OP = 'UPDATE' THEN
    v_work_id := NEW.id;
    v_before := public.work_credit_json(OLD);
    v_after := public.work_credit_json(NEW);
  ELSE
    v_work_id := OLD.id;
    v_before := public.work_credit_json(OLD);
    v_after := NULL;
  END IF;

  INSERT INTO public.audit_logs (
    user_id, entity_type, entity_id, action,
    previous_value, new_value, metadata
  ) VALUES (
    v_actor_id,
    'work',
    v_work_id::TEXT,
    pg_catalog.lower(TG_OP),
    v_before,
    v_after,
    pg_catalog.jsonb_build_object(
      'source', 'authenticated_work_table_write',
      'operation', pg_catalog.lower(TG_OP),
      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    )
  );

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_voice_actor_work_link(p_user_id uuid, p_request_id uuid, p_work_id bigint, p_expected_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(work_id bigint, audit_log_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_work public.work%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_fingerprint TEXT;
  v_voice_actor_id BIGINT;
  v_audit_id UUID;
  v_removed_votes JSONB;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL OR p_work_id IS NULL OR p_work_id <= 0 THEN
    RAISE EXCEPTION 'Voice actor work deletion fields are invalid'
      USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voice-work-request:' || p_user_id::TEXT || ':' || p_request_id::TEXT, 0)
  );
  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'delete_voice_actor_work_link',
    'work_id', p_work_id,
    'expected_updated_at', p_expected_updated_at
  )::TEXT);
  SELECT audit.* INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_user_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint
       OR v_existing_audit.entity_type <> 'work'
       OR v_existing_audit.action <> 'delete' THEN
      RAISE EXCEPTION 'Request id was already used with different work data'
        USING ERRCODE = '23505';
    END IF;
    v_voice_actor_id := NULLIF(v_existing_audit.previous_value ->> 'voice_actor_id', '')::BIGINT;
    PERFORM public.require_voice_actor_work_permission(p_user_id, v_voice_actor_id);
    RETURN QUERY SELECT p_work_id, v_existing_audit.id, TRUE;
    RETURN;
  END IF;

  SELECT work.* INTO v_work
  FROM public.work AS work
  WHERE work.id = p_work_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.require_voice_actor_work_permission(p_user_id, v_work.voice_actor_id);
  IF v_work.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Work changed since it was loaded' USING ERRCODE = '40001';
  END IF;

  PERFORM pg_catalog.set_config('app.controlled_voice_actor_work_mutation', 'true', TRUE);
  WITH removed AS (
    DELETE FROM public.votes AS vote WHERE vote.work_id = p_work_id RETURNING vote.*
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(removed) ORDER BY removed.id), '[]'::JSONB)
  INTO v_removed_votes
  FROM removed;
  DELETE FROM public.work AS work WHERE work.id = p_work_id;
  v_audit_id := public.audit_voice_actor_work_mutation(
    p_user_id, p_request_id, v_fingerprint, p_work_id, 'delete',
    public.work_credit_json(v_work), 'null'::JSONB,
    pg_catalog.jsonb_build_object(
      'dubbing_project_id', v_work.dubbing_project_id,
      'voice_actor_id', v_work.voice_actor_id,
      'restore_snapshot', TRUE
    ) || CASE WHEN v_removed_votes <> '[]'::JSONB
      THEN pg_catalog.jsonb_build_object('removed_votes', v_removed_votes)
      ELSE '{}'::JSONB
    END
  );
  RETURN QUERY SELECT p_work_id, v_audit_id, FALSE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.preview_voice_actor_merge(p_keep_id bigint, p_other_ids bigint[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ids bigint[];
  v_profiles jsonb;
  v_fields jsonb;
  v_effects jsonb;
  v_snapshot jsonb;
  v_blockers text[] := ARRAY[]::text[];
BEGIN
  IF p_keep_id IS NULL OR p_keep_id <= 0
    OR COALESCE(cardinality(p_other_ids), 0) NOT BETWEEN 1 AND 19
    OR EXISTS (SELECT 1 FROM unnest(p_other_ids) AS id WHERE id IS NULL OR id <= 0 OR id = p_keep_id)
    OR cardinality(p_other_ids) <> (SELECT count(DISTINCT id) FROM unnest(p_other_ids) AS id) THEN
    RAISE EXCEPTION 'Choose a survivor and one to nineteen distinct duplicates' USING ERRCODE = '22023';
  END IF;
  v_ids := array_append(p_other_ids, p_keep_id);

  SELECT jsonb_agg(jsonb_build_object('id', actor.id, 'firstname', actor.firstname,
    'lastname', actor.lastname) ORDER BY actor.id) INTO v_profiles
  FROM public.voice_actors AS actor WHERE actor.id = ANY(v_ids);
  IF COALESCE(jsonb_array_length(v_profiles), 0) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'One or more voice actors were not found' USING ERRCODE = 'P0002';
  END IF;

  WITH options AS (
    SELECT actor.id, field.name, field.value
    FROM public.voice_actors AS actor
    LEFT JOIN public.images AS image
      ON image.bucket = 'voice_actor_profile_pictures' AND image.path = actor.profile_picture
    CROSS JOIN LATERAL jsonb_each(jsonb_build_object(
      'firstname', actor.firstname,
      'lastname', actor.lastname,
      'bio', CASE WHEN NULLIF(btrim(actor.bio), '') IS NOT NULL THEN actor.bio END,
      'nationality', CASE WHEN NULLIF(btrim(actor.nationality), '') IS NOT NULL THEN actor.nationality END,
      'date_of_birth', actor.date_of_birth,
      'tmdb_id', actor.tmdb_id,
      'wikidata_id', CASE WHEN NULLIF(btrim(actor.wikidata_id), '') IS NOT NULL THEN actor.wikidata_id END,
      'awards', CASE WHEN NULLIF(btrim(actor.awards), '') IS NOT NULL THEN actor.awards END,
      'years_active', CASE WHEN NULLIF(btrim(actor.years_active), '') IS NOT NULL THEN actor.years_active END,
      'social_media_links', CASE WHEN actor.social_media_links::jsonb IN ('{}', '[]') THEN NULL ELSE actor.social_media_links END,
      'profile_picture', CASE WHEN NULLIF(btrim(actor.profile_picture), '') IS NOT NULL THEN
        jsonb_build_object('path', actor.profile_picture, 'credit', CASE WHEN image.path IS NOT NULL THEN
          jsonb_build_object('author', image.author, 'sourceUrl', image.source_url, 'license', image.license)
        END)
      END
    )) AS field(name, value)
    WHERE actor.id = ANY(v_ids) AND field.value <> 'null'::jsonb
  ), fields AS (
    SELECT name, count(DISTINCT value) > 1 AS conflict,
      jsonb_agg(jsonb_build_object('actorId', id, 'value', value)
        ORDER BY (id = p_keep_id) DESC, id) AS choices
    FROM options GROUP BY name
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('field', name, 'conflict', conflict,
    'options', choices) ORDER BY name), '[]'::jsonb) INTO v_fields
  FROM fields;

  WITH mapping AS MATERIALIZED (
    SELECT * FROM private.voice_actor_merge_credits(p_keep_id, p_other_ids)
  )
  SELECT jsonb_build_object(
    'creditsToMove', (SELECT count(*) FROM public.work AS work
      WHERE work.voice_actor_id = ANY(p_other_ids)
        AND NOT EXISTS (SELECT 1 FROM mapping WHERE mapping.id = work.id)),
    'creditsToConsolidate', (SELECT count(*) FROM mapping),
    'creditConflicts', (SELECT count(*) FROM mapping WHERE metadata_conflict)
  ) INTO v_effects;

  IF (v_effects ->> 'creditConflicts')::integer > 0 THEN
    v_blockers := array_append(v_blockers, 'credit_metadata_conflict');
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_voice_actor_links WHERE voice_actor_id = ANY(p_other_ids)) THEN
    v_blockers := array_append(v_blockers, 'profile_claim_transfer');
  END IF;
  -- Contradictory identity evidence must be corrected before applying a merge.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_fields) AS field
    WHERE field ->> 'field' IN ('tmdb_id', 'wikidata_id') AND (field ->> 'conflict')::boolean
  ) THEN
    v_blockers := array_append(v_blockers, 'external_id_conflict');
  END IF;

  -- Include the affected relationship rows in the fingerprint, even when counts stay the same.
  SELECT jsonb_build_object(
    'profiles', (SELECT jsonb_agg(to_jsonb(actor) ORDER BY actor.id)
      FROM public.voice_actors AS actor WHERE actor.id = ANY(v_ids)),
    'credits', (SELECT jsonb_agg(public.work_credit_json(work) ORDER BY work.id)
      FROM public.work AS work WHERE work.voice_actor_id = ANY(v_ids)),
    'votes', (SELECT jsonb_agg(to_jsonb(vote) ORDER BY vote.id) FROM public.votes AS vote
      JOIN public.work AS work ON work.id = vote.work_id WHERE work.voice_actor_id = ANY(v_ids)),
    'claims', (SELECT jsonb_agg(to_jsonb(link) ORDER BY link.id)
      FROM public.user_voice_actor_links AS link WHERE link.voice_actor_id = ANY(v_ids)),
    'subscriptions', (SELECT jsonb_agg(to_jsonb(subscription) ORDER BY user_id, voice_actor_id)
      FROM public.voice_actor_subscriptions AS subscription WHERE voice_actor_id = ANY(v_ids)),
    'crew', (SELECT jsonb_agg(to_jsonb(crew) ORDER BY crew.id)
      FROM public.dubbing_project_crew AS crew WHERE person_id = ANY(v_ids))
  ) INTO v_snapshot;

  RETURN jsonb_build_object(
    'keepId', p_keep_id, 'actors', v_profiles, 'fields', v_fields,
    'effects', v_effects, 'blockers', to_jsonb(v_blockers),
    'previewToken', encode(sha256(convert_to(jsonb_build_array(
      p_keep_id, v_fields, v_effects, v_blockers, v_snapshot
    )::text, 'UTF8')), 'hex')
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_regional_project_actor_assignments(p_content_id bigint, p_content_type text, p_dubbing_language text, p_operations jsonb, p_actor_id uuid, p_request_id uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor_role TEXT;
  v_prior_auth_sub TEXT;
  v_project_id BIGINT;
  v_media_id BIGINT;
  v_project public.dubbing_projects%ROWTYPE;
  v_project_created BOOLEAN := FALSE;
  v_operation RECORD;
  v_work_ids BIGINT[];
  v_work_count INTEGER;
  v_affected_rows INTEGER;
  v_current_work public.work%ROWTYPE;
  v_new_work public.work%ROWTYPE;
  v_previous_work JSONB;
  v_new_work_json JSONB;
  v_changed_fields TEXT[];
  v_action TEXT;
  v_audit_log_id UUID;
  v_audit_events JSONB := '[]'::JSONB;
  v_event JSONB;
  v_payload JSONB;
  v_fingerprint TEXT;
  v_existing_request private.regional_assignment_requests%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'A verified admin and request id are required' USING ERRCODE = '28000';
  END IF;

  SELECT actor.raw_app_meta_data ->> 'role'
  INTO v_actor_role
  FROM auth.users AS actor
  WHERE actor.id = p_actor_id
  FOR SHARE;

  IF NOT FOUND OR v_actor_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'An administrator is required for regional assignment writes'
      USING ERRCODE = '42501';
  END IF;

  v_prior_auth_sub := pg_catalog.current_setting('request.jwt.claim.sub', TRUE);

  IF p_content_id IS NULL OR p_content_id <= 0
    OR p_content_type IS NULL
    OR p_content_type NOT IN ('movie', 'tv', 'video_game', 'audiobook', 'podcast', 'advertisement', 'toy')
    OR p_dubbing_language IS NULL
    OR NOT public.is_valid_dubbing_language(p_dubbing_language) THEN
    RAISE EXCEPTION 'A valid media selection and regional dubbing language are required'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_operations) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Assignment operations must be a JSON array'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_operations) = 0 THEN
    RAISE EXCEPTION 'At least one assignment operation is required'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_operations) AS item(value)
    WHERE jsonb_typeof(item.value) IS DISTINCT FROM 'object'
      OR NOT (item.value ?& ARRAY['actor_id', 'work_id', 'expected_voice_actor_id', 'voice_actor_id'])
      OR (item.value - ARRAY['actor_id', 'work_id', 'expected_voice_actor_id', 'voice_actor_id']) <> '{}'::JSONB
  ) THEN
    RAISE EXCEPTION 'Each assignment operation must use only the supported fields'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_operations) AS item(value)
    WHERE jsonb_typeof(item.value -> 'actor_id') IS DISTINCT FROM 'number'
      OR (item.value ->> 'actor_id') !~ '^[0-9]+$'
      OR (
        jsonb_typeof(item.value -> 'work_id') IS DISTINCT FROM 'null'
        AND (
          jsonb_typeof(item.value -> 'work_id') IS DISTINCT FROM 'number'
          OR (item.value ->> 'work_id') !~ '^[0-9]+$'
        )
      )
      OR (
        jsonb_typeof(item.value -> 'expected_voice_actor_id') IS DISTINCT FROM 'null'
        AND (
          jsonb_typeof(item.value -> 'expected_voice_actor_id') IS DISTINCT FROM 'number'
          OR (item.value ->> 'expected_voice_actor_id') !~ '^[0-9]+$'
        )
      )
      OR (
        jsonb_typeof(item.value -> 'voice_actor_id') IS DISTINCT FROM 'null'
        AND (
          jsonb_typeof(item.value -> 'voice_actor_id') IS DISTINCT FROM 'number'
          OR (item.value ->> 'voice_actor_id') !~ '^[0-9]+$'
        )
      )
  ) THEN
    RAISE EXCEPTION 'Assignment IDs must be positive integer values or null where allowed'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_operations) AS operation(
      actor_id BIGINT,
      work_id BIGINT,
      expected_voice_actor_id BIGINT,
      voice_actor_id BIGINT
    )
    WHERE operation.actor_id IS NULL
      OR operation.actor_id <= 0
      OR (operation.work_id IS NOT NULL AND operation.work_id <= 0)
      OR (operation.expected_voice_actor_id IS NOT NULL AND operation.expected_voice_actor_id <= 0)
      OR (operation.voice_actor_id IS NOT NULL AND operation.voice_actor_id <= 0)
      OR (operation.work_id IS NULL AND operation.voice_actor_id IS NULL)
      OR (operation.work_id IS NULL AND operation.expected_voice_actor_id IS NOT NULL)
      OR (operation.work_id IS NOT NULL
        AND operation.expected_voice_actor_id IS NOT DISTINCT FROM operation.voice_actor_id)
  ) OR EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_operations) AS operation(
      actor_id BIGINT,
      work_id BIGINT,
      expected_voice_actor_id BIGINT,
      voice_actor_id BIGINT
    )
    GROUP BY operation.actor_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Each assignment operation must describe one actual change for a unique actor'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_operations) AS operation(
      actor_id BIGINT,
      work_id BIGINT,
      expected_voice_actor_id BIGINT,
      voice_actor_id BIGINT
    )
    LEFT JOIN public.voice_actors AS voice_actor ON voice_actor.id = operation.voice_actor_id
    WHERE operation.voice_actor_id IS NOT NULL AND voice_actor.id IS NULL
  ) THEN
    RAISE EXCEPTION 'A selected voice actor does not exist' USING ERRCODE = '23503';
  END IF;

  v_payload := jsonb_build_object(
    'content_id', p_content_id,
    'content_type', p_content_type,
    'dubbing_language', p_dubbing_language,
    'operations', p_operations
  );
  -- Store the canonical JSONB form rather than a short hash. Request IDs are
  -- idempotency keys, so a collision must never make a different payload look
  -- like a successful retry.
  v_fingerprint := v_payload::TEXT;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT request.*
  INTO v_existing_request
  FROM private.regional_assignment_requests AS request
  WHERE request.actor_id = p_actor_id AND request.request_id = p_request_id;

  IF FOUND THEN
    IF v_existing_request.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used with a different assignment payload'
        USING ERRCODE = 'PT409';
    END IF;
    RETURN v_existing_request.result_project_id;
  END IF;

  -- The unique media+region key makes project creation race safe. A conflict
  -- leaves the existing project's status untouched.
  v_media_id := private.resolve_media(p_content_type, p_content_id);

  INSERT INTO public.dubbing_projects(media_id, language, status)
  VALUES (v_media_id, p_dubbing_language, 'validated')
  ON CONFLICT (media_id, language) DO NOTHING
  RETURNING * INTO v_project;
  v_project_created := FOUND;

  IF v_project_created THEN
    v_project_id := v_project.id;
  ELSE
    SELECT project.* INTO v_project
    FROM public.dubbing_projects AS project
    WHERE project.media_id = v_media_id
      AND project.language = p_dubbing_language
    FOR UPDATE;
    v_project_id := v_project.id;
  END IF;

  IF v_project_id IS NULL THEN
    RAISE EXCEPTION 'Unable to lock the regional dubbing project';
  END IF;

  IF v_project_created THEN
    SELECT ARRAY(SELECT jsonb_object_keys(to_jsonb(v_project)) ORDER BY 1)
    INTO v_changed_fields;
    INSERT INTO public.audit_logs (
      user_id, entity_type, entity_id, action, previous_value, new_value
    ) VALUES (
      p_actor_id, 'dubbing_project', v_project_id::TEXT, 'create', NULL, to_jsonb(v_project)
    ) RETURNING id INTO v_audit_log_id;
    v_audit_events := v_audit_events || jsonb_build_array(jsonb_build_object(
      'audit_log_id', v_audit_log_id,
      'changed_fields', to_jsonb(v_changed_fields),
      'metadata', jsonb_build_object('source', '/api/admin/dubbing-project', 'entity', 'dubbing_project')
    ));
  END IF;

  FOR v_operation IN
    SELECT operation.actor_id,
           operation.work_id,
           operation.expected_voice_actor_id,
           operation.voice_actor_id
    FROM jsonb_to_recordset(p_operations) AS operation(
      actor_id BIGINT,
      work_id BIGINT,
      expected_voice_actor_id BIGINT,
      voice_actor_id BIGINT
    )
    ORDER BY operation.actor_id
  LOOP
    SELECT coalesce(array_agg(locked_work.id ORDER BY locked_work.id), ARRAY[]::BIGINT[])
      INTO v_work_ids
    FROM (
      SELECT work.id
      FROM public.work AS work
      WHERE work.dubbing_project_id = v_project_id
        AND work.actor_id = v_operation.actor_id
      ORDER BY work.id
      FOR UPDATE
    ) AS locked_work;

    v_work_count := cardinality(v_work_ids);
    IF v_work_count > 1 THEN
      RAISE EXCEPTION 'Actor % has multiple works in this regional project and cannot be edited through this form',
        v_operation.actor_id
        USING ERRCODE = '55000';
    END IF;

    IF v_operation.work_id IS NULL THEN
      IF v_work_count <> 0 THEN
        RAISE EXCEPTION 'The assignment changed since it was loaded; reload before saving'
          USING ERRCODE = 'PT409';
      END IF;

      INSERT INTO public.work(
        dubbing_project_id,
        actor_id,
        voice_actor_id,
        performance,
        status,
        created_by,
        updated_by
      ) VALUES (
        v_project_id,
        v_operation.actor_id,
        v_operation.voice_actor_id,
        'voice',
        'validated',
        p_actor_id,
        p_actor_id
      ) RETURNING * INTO v_new_work;

      v_action := 'create';
      v_previous_work := NULL;
      v_new_work_json := public.work_credit_json(v_new_work);
      SELECT ARRAY(SELECT jsonb_object_keys(v_new_work_json) ORDER BY 1)
      INTO v_changed_fields;
    ELSE
      IF v_work_count <> 1 OR v_work_ids[1] IS DISTINCT FROM v_operation.work_id THEN
        RAISE EXCEPTION 'Work % is stale or does not belong to actor % in this regional project',
          v_operation.work_id, v_operation.actor_id
          USING ERRCODE = 'PT409';
      END IF;

      SELECT work.* INTO v_current_work
      FROM public.work AS work
      WHERE work.id = v_operation.work_id
        AND work.dubbing_project_id = v_project_id
        AND work.actor_id = v_operation.actor_id
      FOR UPDATE;

      IF NOT FOUND OR v_current_work.voice_actor_id IS DISTINCT FROM v_operation.expected_voice_actor_id THEN
        RAISE EXCEPTION 'Assignment changed since it was loaded; reload before saving'
          USING ERRCODE = 'PT409';
      END IF;

      v_previous_work := public.work_credit_json(v_current_work);
      IF v_operation.voice_actor_id IS NULL THEN
        DELETE FROM public.work
        WHERE id = v_operation.work_id
          AND dubbing_project_id = v_project_id
          AND actor_id = v_operation.actor_id;
        GET DIAGNOSTICS v_affected_rows = ROW_COUNT;
        IF v_affected_rows <> 1 THEN
          RAISE EXCEPTION 'Work % changed while the assignment was being saved', v_operation.work_id
            USING ERRCODE = 'PT409';
        END IF;
        v_action := 'delete';
        v_new_work_json := NULL;
        SELECT ARRAY(SELECT jsonb_object_keys(v_previous_work) ORDER BY 1)
        INTO v_changed_fields;
      ELSE
        -- The service-role RPC has no user subject in auth.uid(). Set the
        -- verified caller only while the existing work timestamp trigger runs.
        PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_actor_id::TEXT, TRUE);
        UPDATE public.work
        SET voice_actor_id = v_operation.voice_actor_id
        WHERE id = v_operation.work_id
          AND dubbing_project_id = v_project_id
          AND actor_id = v_operation.actor_id
        RETURNING * INTO v_new_work;
        GET DIAGNOSTICS v_affected_rows = ROW_COUNT;
        IF v_affected_rows <> 1 THEN
          RAISE EXCEPTION 'Work % changed while the assignment was being saved', v_operation.work_id
            USING ERRCODE = 'PT409';
        END IF;
        PERFORM pg_catalog.set_config('request.jwt.claim.sub', coalesce(v_prior_auth_sub, ''), TRUE);
        v_action := 'update';
        v_new_work_json := public.work_credit_json(v_new_work);
        SELECT ARRAY(
          SELECT field_name
          FROM (
            SELECT jsonb_object_keys(v_previous_work) AS field_name
            UNION
            SELECT jsonb_object_keys(v_new_work_json) AS field_name
          ) AS fields
          WHERE v_previous_work -> field_name IS DISTINCT FROM v_new_work_json -> field_name
          ORDER BY field_name
        ) INTO v_changed_fields;
      END IF;
    END IF;

    INSERT INTO public.audit_logs (
      user_id, entity_type, entity_id, action, previous_value, new_value
    ) VALUES (
      p_actor_id,
      'work',
      CASE WHEN v_action = 'create' THEN v_new_work.id::TEXT ELSE v_operation.work_id::TEXT END,
      v_action,
      v_previous_work,
      v_new_work_json
    ) RETURNING id INTO v_audit_log_id;
    v_audit_events := v_audit_events || jsonb_build_array(jsonb_build_object(
      'audit_log_id', v_audit_log_id,
      'changed_fields', to_jsonb(v_changed_fields),
      'metadata', jsonb_build_object(
        'source', '/api/admin/dubbing-project',
        'actor_id', v_operation.actor_id,
        'operation', v_action
      )
    ));
  END LOOP;

  INSERT INTO private.regional_assignment_requests (
    actor_id, request_id, request_fingerprint, result_project_id, metadata
  ) VALUES (
    p_actor_id,
    p_request_id,
    v_fingerprint,
    v_project_id,
    jsonb_build_object(
      'source', '/api/admin/dubbing-project',
      'content_id', p_content_id,
      'content_type', p_content_type,
      'dubbing_language', p_dubbing_language,
      'operation_count', jsonb_array_length(p_operations)
    )
  );

  FOR v_event IN SELECT value FROM jsonb_array_elements(v_audit_events) AS event(value)
  LOOP
    INSERT INTO private.regional_assignment_request_audits (
      actor_id, request_id, audit_log_id, changed_fields, metadata
    ) VALUES (
      p_actor_id,
      p_request_id,
      (v_event ->> 'audit_log_id')::UUID,
      ARRAY(SELECT jsonb_array_elements_text(v_event -> 'changed_fields')),
      v_event -> 'metadata'
    );
  END LOOP;

  RETURN v_project_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_voice_actor_work_performance(p_user_id uuid, p_request_id uuid, p_work_id bigint, p_expected_updated_at timestamp with time zone, p_performance text)
 RETURNS TABLE(work_id bigint, audit_log_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_work public.work%ROWTYPE;
  v_verified BOOLEAN;
  v_before public.work%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_fingerprint TEXT;
  v_audit_id UUID;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL OR p_work_id IS NULL OR p_work_id <= 0
     OR p_performance IS NULL
     OR p_performance NOT IN ('dialogues', 'chant', 'dialogues & chant', 'bruitages', 'narration', 'ambiances', 'voice') THEN
    RAISE EXCEPTION 'Voice actor performance update fields are invalid'
      USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voice-work-request:' || p_user_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT work.* INTO v_work
  FROM public.work AS work
  WHERE work.id = p_work_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work not found' USING ERRCODE = 'P0002';
  END IF;
  v_verified := public.work_contribution_privilege(p_user_id, v_work.voice_actor_id);
  IF v_work.reviewed_status = 'accepted' AND NOT v_verified THEN
    RAISE EXCEPTION 'Verified credits can only be changed by trusted users' USING ERRCODE = '42501';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'update_voice_actor_work_performance',
    'work_id', p_work_id,
    'expected_updated_at', p_expected_updated_at,
    'performance', p_performance
  )::TEXT);
  SELECT audit.* INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_user_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint
       OR v_existing_audit.entity_type <> 'work'
       OR v_existing_audit.action <> 'update' THEN
      RAISE EXCEPTION 'Request id was already used with different work data'
        USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT p_work_id, v_existing_audit.id, TRUE;
    RETURN;
  END IF;

  IF v_work.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Work changed since it was loaded' USING ERRCODE = 'PT409';
  END IF;
  v_before := v_work;
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_user_id::TEXT, TRUE);
  PERFORM pg_catalog.set_config('app.controlled_voice_actor_work_mutation', 'true', TRUE);
  UPDATE public.work AS work
  SET performance = p_performance,
      reviewed_status = CASE WHEN v_verified THEN 'accepted' ELSE 'waiting' END,
      updated_by = p_user_id
  WHERE work.id = p_work_id
  RETURNING work.* INTO v_work;

  v_audit_id := public.audit_voice_actor_work_mutation(
    p_user_id, p_request_id, v_fingerprint, v_work.id, 'update',
    public.work_credit_json(v_before), public.work_credit_json(v_work),
    pg_catalog.jsonb_build_object('voice_actor_id', v_work.voice_actor_id)
  );
  RETURN QUERY SELECT v_work.id, v_audit_id, FALSE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_work_review_status_controlled(p_actor_id uuid, p_request_id uuid, p_work_id bigint, p_expected_updated_at timestamp with time zone, p_reviewed_status text)
 RETURNS TABLE(work_id bigint, audit_log_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor_metadata JSONB;
  v_voice_actor_id BIGINT;
  v_voice_actor_link_id UUID;
  v_before public.work%ROWTYPE;
  v_after public.work%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_fingerprint TEXT;
  v_audit_log_id UUID;
BEGIN
  IF p_actor_id IS NULL OR p_work_id IS NULL OR p_work_id <= 0
     OR p_expected_updated_at IS NULL
     OR p_reviewed_status IS NULL
     OR p_reviewed_status NOT IN ('waiting', 'accepted', 'rejected') THEN
    RAISE EXCEPTION 'Review status update fields are invalid'
      USING ERRCODE = '22023';
  END IF;

  IF p_request_id IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'work-review-request:' || p_actor_id::TEXT || ':' || p_request_id::TEXT,
        0
      )
    );
  END IF;

  SELECT users.raw_app_meta_data
  INTO v_actor_metadata
  FROM auth.users AS users
  WHERE users.id = p_actor_id
  FOR SHARE OF users;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authenticated actor was not found' USING ERRCODE = '28000';
  END IF;
  PERFORM private.assert_contributor(p_actor_id);

  SELECT work.* INTO v_before
  FROM public.work AS work
  WHERE work.id = p_work_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work not found' USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(v_actor_metadata ->> 'role' = 'admin', FALSE)
     OR COALESCE(v_actor_metadata ->> 'trusted' = 'true', FALSE) THEN
    NULL;
  ELSE
    v_voice_actor_id := v_before.voice_actor_id;
    IF v_voice_actor_id IS NULL THEN
      RAISE EXCEPTION 'Review status update is not authorized' USING ERRCODE = '42501';
    END IF;

    SELECT link.id INTO v_voice_actor_link_id
    FROM public.user_voice_actor_links AS link
    WHERE link.user_id = p_actor_id
      AND link.voice_actor_id = v_voice_actor_id
    FOR KEY SHARE OF link;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Review status update is not authorized' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_request_id IS NOT NULL THEN
    v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
      'operation', 'update_work_review_status',
      'work_id', p_work_id,
      'reviewed_status', p_reviewed_status
    )::TEXT);

    SELECT audit.* INTO v_existing_audit
    FROM public.audit_logs AS audit
    WHERE audit.user_id = p_actor_id
      AND audit.request_id = p_request_id;
    IF FOUND THEN
      IF v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint
         OR v_existing_audit.entity_type <> 'work'
         OR v_existing_audit.entity_id <> p_work_id::TEXT
         OR v_existing_audit.action <> 'update_review_status' THEN
        RAISE EXCEPTION 'Request id was already used with different work data'
          USING ERRCODE = '23505';
      END IF;
      RETURN QUERY SELECT p_work_id, v_existing_audit.id, TRUE;
      RETURN;
    END IF;
  END IF;

  IF v_before.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Work changed since it was loaded' USING ERRCODE = 'PT409';
  END IF;

  IF v_before.reviewed_status IS NOT DISTINCT FROM p_reviewed_status
     AND p_request_id IS NULL THEN
    -- Legacy callers without retry metadata remain compatible. A same-value
    -- retry has no effect and needs no second audit event.
    RETURN QUERY SELECT p_work_id, NULL::UUID, FALSE;
    RETURN;
  ELSIF v_before.reviewed_status IS NOT DISTINCT FROM p_reviewed_status THEN
    v_after := v_before;
  ELSE
    PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_actor_id::TEXT, TRUE);
    PERFORM pg_catalog.set_config('app.controlled_voice_actor_work_mutation', 'true', TRUE);
    UPDATE public.work AS work
    SET reviewed_status = p_reviewed_status,
        updated_by = p_actor_id
    WHERE work.id = p_work_id
    RETURNING work.* INTO v_after;
  END IF;

  v_audit_log_id := public.audit_voice_actor_work_mutation(
    p_actor_id,
    p_request_id,
    v_fingerprint,
    p_work_id,
    'update_review_status',
    public.work_credit_json(v_before),
    public.work_credit_json(v_after),
    pg_catalog.jsonb_build_object('reviewed_status', p_reviewed_status)
  );

  RETURN QUERY SELECT p_work_id, v_audit_log_id, FALSE;
END;
$function$;

-- A label belongs to its title even when an administrative operation moves a
-- credit between dubbing projects. Existing moves retain the exact label.
CREATE FUNCTION private.check_work_character_label_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_label public.media_role_labels%ROWTYPE;
  v_media_id bigint;
BEGIN
  IF NEW.character_label_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_label FROM public.media_role_labels WHERE id = NEW.character_label_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown credit role label' USING ERRCODE = '23503';
  END IF;
  SELECT media_id INTO v_media_id FROM public.dubbing_projects WHERE id = NEW.dubbing_project_id;
  IF v_label.media_id IS DISTINCT FROM v_media_id THEN
    IF TG_OP = 'UPDATE' AND NEW.dubbing_project_id IS DISTINCT FROM OLD.dubbing_project_id
      AND NEW.character_label_id = OLD.character_label_id THEN
      NEW.character_label_id := private.resolve_work_character_label(NEW.dubbing_project_id, v_label.name);
    ELSE
      RAISE EXCEPTION 'The credit role label belongs to a different title' USING ERRCODE = '23503';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.check_work_character_label_scope() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER check_work_character_label_scope
  BEFORE INSERT OR UPDATE OF character_label_id, dubbing_project_id ON public.work
  FOR EACH ROW EXECUTE FUNCTION private.check_work_character_label_scope();

CREATE TRIGGER prevent_duplicate_work_assignment_trigger
  BEFORE INSERT OR UPDATE OF dubbing_project_id, actor_id, game_character_id,
    movie_character_id, show_character_id, character_label_id, voice_actor_id
  ON public.work FOR EACH ROW EXECUTE FUNCTION public.prevent_duplicate_work_assignment();

COMMIT;
