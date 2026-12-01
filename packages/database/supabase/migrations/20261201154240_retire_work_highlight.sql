-- Retire the per-credit `highlight` flag: the game cast order (game_cast_orders) replaces it.
--
-- 1. Backfill. For every game with highlighted credits linked to a game character, the highlighted
--    characters that are not ranked yet are appended to the game's cast order, in the order game
--    pages listed them until now: voiced first, then by name. A character counts as highlighted when
--    any of its credits, in any language, is. Characters already in the order keep their positions,
--    so pages keep showing the same order. Highlighted credits without a game character cannot be
--    ordered and simply lose the flag. Each changed order is written through
--    private.write_game_cast_order (versioned, audited), attributed to the first administrator
--    (required only when some order is written).
-- 2. The credit functions stop reading or writing the flag.
-- 3. The column is dropped.
--
-- Rollout: the database is migrated before the website deploys, so the previous website version,
-- which still selects `work.highlight`, fails to read credits until the new version is live.
-- Accepted for this change.
--
-- Recovery: the flag cannot be rebuilt from the orders (an order is not a set of flags). The audit
-- rows of the backfill (`metadata.source = 'retire_work_highlight'`) list every order it wrote; the
-- previous flags themselves are only in database backups taken before this migration.

-- One explicit transaction (the Supabase CLI adds none), so the backfill, the function changes and the
-- column drop apply together or not at all. Lock credits first so no writer can set a highlight after
-- the backfill reads them (the lock is held through the column drop), and block cast order writes so
-- the backfill never appends to an order that changes under it. Readers of cast orders are not blocked.
BEGIN;

LOCK TABLE public.work IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.game_cast_orders, public.game_cast_order_entries IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
  v_actor UUID;
  v_game RECORD;
  v_before UUID[];
  v_after UUID[];
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.work AS work
    WHERE work.highlight IS TRUE AND work.game_character_id IS NOT NULL
  ) THEN
    RETURN;
  END IF;

  FOR v_game IN
    SELECT DISTINCT project.media_id
    FROM public.work AS work
    JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
    JOIN public.media AS media ON media.id = project.media_id AND media.kind = 'video_game'
    WHERE work.highlight IS TRUE AND work.game_character_id IS NOT NULL
    ORDER BY project.media_id
  LOOP
    SELECT COALESCE(pg_catalog.array_agg(entry.game_character_id ORDER BY entry.position), '{}')
    INTO v_before
    FROM public.game_cast_order_entries AS entry
    WHERE entry.media_id = v_game.media_id;

    SELECT v_before || COALESCE(pg_catalog.array_agg(highlighted.id ORDER BY
        highlighted.voiced DESC, pg_catalog.lower(highlighted.name), highlighted.name, highlighted.id), '{}')
    INTO v_after
    FROM (
      -- Voiced by any of the character's credits in the game; eligible when any of them is highlighted.
      SELECT character.id, character.name,
        pg_catalog.bool_or(work.voice_actor_id IS NOT NULL) AS voiced
      FROM public.game_characters AS character
      JOIN public.work AS work ON work.game_character_id = character.id
      JOIN public.dubbing_projects AS project
        ON project.id = work.dubbing_project_id AND project.media_id = v_game.media_id
      WHERE character.media_id = v_game.media_id
        AND NOT (character.id = ANY (v_before))
      GROUP BY character.id, character.name
      HAVING pg_catalog.bool_or(work.highlight IS TRUE)
    ) AS highlighted;

    IF pg_catalog.cardinality(v_after) > pg_catalog.cardinality(v_before) THEN
      -- Attribution is only needed when an order is written.
      IF v_actor IS NULL THEN
        SELECT users.id INTO v_actor
        FROM auth.users AS users
        WHERE users.raw_app_meta_data ->> 'role' = 'admin'
          AND COALESCE(users.raw_app_meta_data ->> 'blocked', '') <> 'true'
        ORDER BY users.created_at, users.id
        LIMIT 1;
        IF v_actor IS NULL THEN
          RAISE EXCEPTION 'No administrator to attribute the cast order backfill to' USING ERRCODE = '55000';
        END IF;
      END IF;
      PERFORM private.write_game_cast_order(v_actor, v_game.media_id, v_after, NULL, 'retire_work_highlight');
    END IF;
  END LOOP;
END;
$$;

-- 2. Credit functions without the flag (otherwise unchanged).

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
  v_name := CASE WHEN p_changes ? 'character_name' THEN p_changes ->> 'character_name' ELSE v_work.character_name END;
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
      character_name = v_name,
      actor_id = v_actor,
      game_character_id = v_game_character,
      movie_character_id = v_movie_character,
      show_character_id = v_show_character,
      updated_by = p_user_id
  WHERE work.id = p_work_id
  RETURNING work.* INTO v_work;

  v_audit_id := public.audit_voice_actor_work_mutation(
    p_user_id, p_request_id, v_fingerprint, v_work.id, 'update',
    pg_catalog.to_jsonb(v_before), pg_catalog.to_jsonb(v_work),
    pg_catalog.jsonb_build_object('voice_actor_id', v_work.voice_actor_id)
  );
  RETURN QUERY SELECT v_work.id, v_audit_id, FALSE;
END;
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
      'after', pg_catalog.to_jsonb(work) || pg_catalog.jsonb_build_object('cast_rank', entry.position),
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
           'game_character_id', 'movie_character_id', 'show_character_id', 'voice_actor_id', 'performance', 'note', 'status'
         ]::TEXT[])
       )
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
    SELECT COALESCE(jsonb_agg(to_jsonb(work_row) ORDER BY work_row.id), '[]'::JSONB)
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
            public.work_credit_role_key(work.game_character_id, work.movie_character_id, work.show_character_id, work.character_name
            )
          )::TEXT,
          0
        ) AS lock_key
        FROM public.work AS work
        WHERE work.dubbing_project_id = v_project.id
          AND public.work_credit_role_key(work.game_character_id, work.movie_character_id, work.show_character_id, work.character_name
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
                ELSE existing.character_name END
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
            ELSE existing.character_name END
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
  SELECT COALESCE(jsonb_agg(to_jsonb(work_row) ORDER BY work_row.id), '[]'::JSONB)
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

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_cast) AS cast_item(value)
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
         OR v_work.character_name IS DISTINCT FROM (CASE WHEN v_expected_work -> 'character_name' = 'null'::JSONB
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
          character_name = CASE WHEN v_item ? 'character_name' THEN v_item ->> 'character_name' ELSE work.character_name END,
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
        dubbing_project_id, game_character_id, movie_character_id, show_character_id, actor_id, character_name,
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
        CASE WHEN v_item -> 'character_name' IS NULL THEN NULL ELSE v_item ->> 'character_name' END,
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
  SELECT COALESCE(jsonb_agg(to_jsonb(work_row) ORDER BY work_row.id), '[]'::JSONB)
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
    )
  );

  RETURN QUERY SELECT v_project.id, v_project.updated_at, v_audit_id, FALSE;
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
  v_role_key := public.work_credit_role_key(v_identity.game_character_id, v_identity.movie_character_id, v_identity.show_character_id, v_identity.character_name);
  IF v_role_key IS NULL THEN
    RAISE EXCEPTION 'ambiguous work roles cannot be merged' USING ERRCODE = '22023';
  END IF;
  v_lock_key := pg_catalog.hashtextextended(pg_catalog.jsonb_build_array(
    v_identity.dubbing_project_id, v_identity.actor_id, v_identity.voice_actor_id, v_role_key
  )::text, 0);
  PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_key);

  PERFORM 1 FROM public.work WHERE id = ANY(v_supplied_ids) ORDER BY id FOR UPDATE;
  SELECT array_agg(id ORDER BY id) INTO v_actual_ids
  FROM public.work
  WHERE dubbing_project_id IS NOT DISTINCT FROM v_identity.dubbing_project_id
    AND actor_id IS NOT DISTINCT FROM v_identity.actor_id
    AND voice_actor_id IS NOT DISTINCT FROM v_identity.voice_actor_id
    AND public.work_credit_role_key(game_character_id, movie_character_id, show_character_id, character_name) = v_role_key;
  IF v_actual_ids IS DISTINCT FROM v_supplied_ids THEN
    RAISE EXCEPTION 'duplicate group changed' USING ERRCODE = 'PT409';
  END IF;

  IF p_updates ? 'character_name'
     AND v_identity.game_character_id IS NULL
     AND public.work_role_identity_key(NULL, p_updates->>'character_name') IS DISTINCT FROM v_role_key THEN
    RAISE EXCEPTION 'final role name cannot change merge identity' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(to_jsonb(work_row) ORDER BY work_row.id) INTO v_previous_values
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
      character_name = CASE WHEN p_updates ? 'character_name' THEN p_updates->>'character_name' ELSE character_name END,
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

ALTER TABLE public.work DROP COLUMN highlight;

COMMIT;
