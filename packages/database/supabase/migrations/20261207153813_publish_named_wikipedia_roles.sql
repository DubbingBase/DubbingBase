-- Keep source receipts after editorial moves or deletions. The receipt is
-- scoped to one Wikipedia page and dubbing region, across page revisions.
-- Forward recovery can restore the previous RPC implementations and keep the
-- additive records, credits and roles created by this release.
BEGIN;

CREATE TABLE private.wikipedia_imported_credits (
  content_type text NOT NULL,
  content_id bigint NOT NULL,
  language text NOT NULL,
  wikipedia_language text NOT NULL,
  page_id bigint NOT NULL,
  evidence_hash text NOT NULL,
  work_id bigint REFERENCES public.work(id) ON DELETE SET NULL,
  PRIMARY KEY (content_type, content_id, language, wikipedia_language, page_id, evidence_hash)
);
REVOKE ALL ON private.wikipedia_imported_credits FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX wikipedia_imported_credits_work_idx ON private.wikipedia_imported_credits (work_id)
  WHERE work_id IS NOT NULL;

ALTER TABLE public.wikipedia_credit_review
  ADD COLUMN provisional_role_id uuid,
  DROP CONSTRAINT wikipedia_credit_review_check,
  ADD CONSTRAINT wikipedia_credit_review_state_check CHECK (
    (resolved_at IS NULL AND resolved_by IS NULL AND resolution IS NULL
      AND (work_id IS NULL OR provisional_role_id IS NOT NULL))
    OR (resolved_at IS NOT NULL AND resolved_by IS NOT NULL AND resolution IS NOT NULL)
  );

-- Cleanup is limited to the exact automatically created role. A later credit,
-- rank or editorial edit can keep referencing it even after a review moves one credit.
CREATE FUNCTION private.remove_unused_wikipedia_role(p_content_type text, p_role_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  CASE p_content_type
    WHEN 'movie' THEN
      DELETE FROM public.movie_characters AS role WHERE role.id = p_role_id
        AND role.created_by IS NULL AND role.updated_by IS NULL AND role.updated_at = role.created_at
        AND role.character_id IS NULL AND role.wikidata_qid IS NULL
        AND role.tmdb_cast_id IS NULL AND role.tvdb_character_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.work WHERE movie_character_id = role.id);
    WHEN 'tv' THEN
      DELETE FROM public.show_characters AS role WHERE role.id = p_role_id
        AND role.created_by IS NULL AND role.updated_by IS NULL AND role.updated_at = role.created_at
        AND role.character_id IS NULL AND role.wikidata_qid IS NULL
        AND role.tmdb_credit_id IS NULL AND role.tvdb_character_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.work WHERE show_character_id = role.id);
    WHEN 'video_game' THEN
      DELETE FROM public.game_characters AS role WHERE role.id = p_role_id
        AND role.created_by IS NULL AND role.updated_by IS NULL AND role.updated_at = role.created_at
        AND role.character_id IS NULL AND role.wikidata_qid IS NULL AND role.igdb_character_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.work WHERE game_character_id = role.id)
        AND NOT EXISTS (SELECT 1 FROM public.game_cast_order_entries WHERE game_character_id = role.id);
  END CASE;
EXCEPTION WHEN foreign_key_violation THEN
  -- Another write referenced the role before the DELETE could take its lock.
  NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.remove_unused_wikipedia_role(text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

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
  v_source_role_name text;
  v_evidence_hash text;
  v_published_work_id bigint;
  v_provisional boolean;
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
    v_source_role_name := NULLIF(btrim(v_credit->>'source_role_name'), '');
    v_evidence_hash := private.wikipedia_credit_source_hash(v_credit);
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

    SELECT receipt.work_id INTO v_published_work_id
    FROM private.wikipedia_imported_credits AS receipt
    WHERE receipt.content_type = p_content_type AND receipt.content_id = p_content_id
      AND receipt.language = p_language AND receipt.wikipedia_language = p_wikipedia_language
      AND receipt.page_id = p_page_id AND receipt.evidence_hash = v_evidence_hash;
    IF FOUND THEN
      IF v_published_work_id IS NOT NULL THEN
        v_overlapped := v_overlapped + 1;
      END IF;
      CONTINUE;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.wikipedia_credit_review AS review
      WHERE review.content_type = p_content_type AND review.content_id = p_content_id
        AND review.language = p_language
        AND review.wikipedia_language = p_wikipedia_language AND review.page_id = p_page_id
        AND review.evidence_hash = v_evidence_hash
        AND review.resolved_at IS NOT NULL
    ) THEN
      CONTINUE;
    END IF;

    v_reason := NULL;
    v_role_id := NULL;
    v_voice_actor_id := NULL;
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

    v_provisional := COALESCE(v_reason IN ('cast_match', 'existing_role')
      AND length(v_source_role_name) BETWEEN 1 AND 300
      AND v_source_role_name ~ '[[:alnum:]]', false);
    IF v_provisional THEN
      v_name := v_source_role_name;
    END IF;

    IF v_reason IS NULL OR v_provisional THEN
      SELECT array_agg(actor.id ORDER BY actor.id) INTO v_work_ids
      FROM public.voice_actors AS actor
      WHERE lower(actor.firstname) = lower(v_firstname)
        AND lower(actor.lastname) = lower(v_lastname);
      IF cardinality(v_work_ids) > 1 THEN
        v_reason := 'voice_actor';
        v_provisional := false;
      ELSE
        v_voice_actor_id := v_work_ids[1];
      END IF;
    END IF;

    IF (v_reason IS NULL OR v_provisional) AND v_voice_actor_id IS NOT NULL THEN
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
          AND (
            (v_provisional AND lower(btrim(public.character_name(work))) = lower(v_name))
            OR (num_nonnulls(work.movie_character_id, work.show_character_id, work.game_character_id) = 0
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
            )
          )
      ) THEN
        v_reason := 'existing_credit';
        v_provisional := false;
      END IF;
    END IF;

    IF v_reason IS NOT NULL AND NOT v_provisional THEN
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

    IF v_provisional THEN
      -- A tentative role has no provider ID, even when a provider reference was
      -- useful for finding existing legacy assignments above.
      v_reference := NULL;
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
    ) RETURNING id INTO v_published_work_id;

    INSERT INTO private.wikipedia_imported_credits (
      content_type, content_id, language, wikipedia_language, page_id, evidence_hash, work_id
    ) VALUES (
      p_content_type, p_content_id, p_language, p_wikipedia_language, p_page_id,
      v_evidence_hash, v_published_work_id
    );

    IF v_provisional THEN
      -- Adopt previously queued rows for this source even if the revision changed.
      UPDATE public.wikipedia_credit_review AS review
      SET reason = v_reason, work_id = v_published_work_id, provisional_role_id = v_role_id
      WHERE review.content_type = p_content_type AND review.content_id = p_content_id
        AND review.language = p_language AND review.wikipedia_language = p_wikipedia_language
        AND review.page_id = p_page_id AND review.evidence_hash = v_evidence_hash
        AND review.resolved_at IS NULL;
      IF NOT FOUND THEN
        INSERT INTO public.wikipedia_credit_review (
          content_type, content_id, language, wikipedia_language, page_id, revision_id, evidence,
          reason, work_id, provisional_role_id
        ) VALUES (
          p_content_type, p_content_id, p_language, p_wikipedia_language, p_page_id, p_revision_id,
          v_credit, v_reason, v_published_work_id, v_role_id
        );
      END IF;
      v_pending := v_pending + 1;
    END IF;
    v_added := v_added + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'new_voice_actors', v_inserted_actors, 'credits_added', v_added,
    'credits_overlapped', v_overlapped, 'credits_pending', v_pending
  );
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
    OR p_action IS NULL OR p_action NOT IN ('publish', 'dismiss', 'remove')
    OR (p_action = 'publish' AND (num_nonnulls(p_role_id, v_role_name) <> 1
      OR length(v_role_name) > 300 OR p_voice_actor_id <= 0 OR p_existing_work_id <= 0 OR p_actor_id <= 0
      OR (p_existing_work_id IS NOT NULL AND p_actor_id IS NOT NULL)))
    OR (p_action IN ('dismiss', 'remove') AND num_nonnulls(p_role_id, v_role_name, p_voice_actor_id, p_existing_work_id, p_actor_id) <> 0) THEN
    RAISE EXCEPTION 'Invalid Wikipedia credit review decision' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_review FROM public.wikipedia_credit_review WHERE id = p_review_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Wikipedia credit review not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'wikipedia-credit:' || v_review.content_type || ':' || v_review.content_id::text, 0));
  -- Credit deletion holds the work row before its FK updates the review.
  SELECT * INTO STRICT v_review FROM public.wikipedia_credit_review WHERE id = p_review_id;
  IF v_review.work_id IS NOT NULL AND v_review.resolved_at IS NULL THEN
    PERFORM 1 FROM public.work WHERE id = v_review.work_id FOR UPDATE;
  END IF;
  SELECT * INTO STRICT v_review FROM public.wikipedia_credit_review WHERE id = p_review_id FOR UPDATE;
  IF v_review.resolved_at IS NOT NULL THEN
    RAISE EXCEPTION 'This Wikipedia credit has already been reviewed' USING ERRCODE = 'PT409';
  END IF;

  IF p_action = 'publish' AND v_review.provisional_role_id IS NULL AND EXISTS (
    SELECT 1 FROM private.wikipedia_imported_credits AS receipt
    WHERE receipt.content_type = v_review.content_type AND receipt.content_id = v_review.content_id
      AND receipt.language = v_review.language AND receipt.wikipedia_language = v_review.wikipedia_language
      AND receipt.page_id = v_review.page_id AND receipt.evidence_hash = v_review.evidence_hash
  ) THEN
    RAISE EXCEPTION 'This Wikipedia credit was already imported' USING ERRCODE = 'PT409';
  END IF;

  IF p_action = 'remove' THEN
    IF v_review.provisional_role_id IS NULL OR v_review.work_id IS NULL THEN
      RAISE EXCEPTION 'No provisional credit to remove' USING ERRCODE = 'PT409';
    END IF;
    SELECT * INTO STRICT v_work FROM public.work WHERE id = v_review.work_id FOR UPDATE;
    IF v_review.provisional_role_id IS DISTINCT FROM
        COALESCE(v_work.movie_character_id, v_work.show_character_id, v_work.game_character_id)
      OR v_work.updated_by IS NOT NULL OR v_work.reviewed_status IN ('accepted', 'rejected') THEN
      RAISE EXCEPTION 'The provisional credit has already been edited' USING ERRCODE = 'PT409';
    END IF;
    PERFORM public.delete_voice_actor_work_link(p_admin_id, v_request_id, v_work.id, v_work.updated_at);
    PERFORM private.remove_unused_wikipedia_role(v_review.content_type, v_review.provisional_role_id);
  END IF;

  IF p_action IN ('dismiss', 'remove') THEN
    UPDATE public.wikipedia_credit_review AS review
    SET resolution = CASE WHEN p_action = 'dismiss' AND v_review.work_id IS NOT NULL
      THEN 'published' ELSE 'dismissed' END, resolved_at = clock_timestamp(), resolved_by = p_admin_id
    WHERE review.content_type = v_review.content_type AND review.content_id = v_review.content_id
      AND review.language = v_review.language AND review.wikipedia_language = v_review.wikipedia_language
      AND review.page_id = v_review.page_id AND review.evidence_hash = v_review.evidence_hash
      AND review.resolved_at IS NULL;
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

  IF v_review.provisional_role_id IS NOT NULL THEN
    IF v_review.work_id IS NULL OR p_existing_work_id IS NOT NULL OR p_voice_actor_id IS NOT NULL THEN
      RAISE EXCEPTION 'A provisional credit can only be moved to another role' USING ERRCODE = 'PT409';
    END IF;
    SELECT work.* INTO v_work
    FROM public.work JOIN public.dubbing_projects AS project ON project.id = work.dubbing_project_id
    WHERE work.id = v_review.work_id AND project.media_id = v_media.id AND project.language = v_review.language
    FOR UPDATE OF work;
    IF NOT FOUND OR v_review.provisional_role_id IS DISTINCT FROM
        COALESCE(v_work.movie_character_id, v_work.show_character_id, v_work.game_character_id) THEN
      RAISE EXCEPTION 'The provisional credit has already been moved' USING ERRCODE = 'PT409';
    END IF;
    IF v_role_id IS DISTINCT FROM v_review.provisional_role_id
      OR (p_actor_id IS NOT NULL AND p_actor_id IS DISTINCT FROM v_work.actor_id) THEN
      IF EXISTS (
        SELECT 1 FROM public.work AS linked
        WHERE linked.dubbing_project_id = v_work.dubbing_project_id
          AND linked.id <> v_work.id
          AND linked.voice_actor_id = v_work.voice_actor_id
          AND v_role_id IN (linked.movie_character_id, linked.show_character_id, linked.game_character_id)
      ) THEN
        RAISE EXCEPTION 'The voice actor already has a credit for this role' USING ERRCODE = 'PT409';
      END IF;
      PERFORM public.update_voice_actor_work_credit(p_admin_id, gen_random_uuid(), v_work.id,
        v_work.updated_at, jsonb_build_object(v_role_field, v_role_id)
          || CASE WHEN p_actor_id IS NOT NULL THEN jsonb_build_object('actor_id', p_actor_id) ELSE '{}'::jsonb END);
      IF v_role_id IS DISTINCT FROM v_review.provisional_role_id THEN
        PERFORM private.remove_unused_wikipedia_role(v_review.content_type, v_review.provisional_role_id);
      END IF;
    END IF;
    v_work_id := v_work.id;
  ELSIF p_existing_work_id IS NOT NULL THEN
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

  UPDATE public.wikipedia_credit_review AS review
  SET resolution = 'published', resolved_at = clock_timestamp(), resolved_by = p_admin_id, work_id = v_work_id
  WHERE review.content_type = v_review.content_type AND review.content_id = v_review.content_id
    AND review.language = v_review.language AND review.wikipedia_language = v_review.wikipedia_language
    AND review.page_id = v_review.page_id AND review.evidence_hash = v_review.evidence_hash
    AND review.resolved_at IS NULL;
  RETURN v_work_id;
END;
$function$;

COMMIT;
