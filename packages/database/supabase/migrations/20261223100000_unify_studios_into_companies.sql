-- Studios become companies with roles. A dubbing studio, a toy maker and a publisher are the same
-- kind of record, and any of them can be the company of a dubbing project.
--
-- The table is renamed, so ids, foreign keys, grants, policies and triggers carry over:
-- dubbing_projects.studio_id keeps its name and now references any company, and /studio/{id} keeps
-- resolving. Every existing studio gets the role `studio`; VTech, which only makes the toy its
-- voices are in, becomes a `manufacturer` and keeps its project and credits.
--
-- A `studios` view stays for readers and writers of the old name (the running website, while this
-- migration is applied before the new one is deployed). Drop it in a later migration.
--
-- Rollback: drop the view, rename companies back to studios, drop the roles column, and restore the
-- previous function definitions. No row is deleted here.

ALTER TABLE public.studios RENAME TO companies;
ALTER SEQUENCE public.studios_id_seq RENAME TO companies_id_seq;
ALTER TABLE public.companies RENAME CONSTRAINT studios_pkey TO companies_pkey;
ALTER TABLE public.companies RENAME CONSTRAINT studios_name_key TO companies_name_key;
ALTER POLICY "Allow public read access to studios" ON public.companies
  RENAME TO "Allow public read access to companies";
ALTER POLICY "Allow trusted editor writes to studios" ON public.companies
  RENAME TO "Allow trusted editor writes to companies";
ALTER POLICY "Allow admin/editor delete to studios" ON public.companies
  RENAME TO "Allow admin/editor delete to companies";

ALTER TABLE public.companies
  ADD COLUMN roles TEXT[] NOT NULL DEFAULT ARRAY['studio']::TEXT[]
  CONSTRAINT companies_roles_check CHECK (
    cardinality(roles) > 0
    AND roles <@ ARRAY['studio', 'manufacturer', 'publisher']::TEXT[]
  );
CREATE INDEX companies_roles_idx ON public.companies USING gin (roles);

-- A migration has no actor, so the audit trigger records nothing.
UPDATE public.companies SET roles = ARRAY['manufacturer']::TEXT[] WHERE name = 'VTech';

CREATE VIEW public.studios WITH (security_invoker = true) AS
  SELECT * FROM public.companies;
REVOKE ALL ON public.studios FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.studios TO anon, authenticated, service_role;
GRANT INSERT (name, description, country, city, website_url, logo_url, social_media_links),
  UPDATE (name, description, country, city, website_url, logo_url, social_media_links),
  DELETE ON public.studios TO authenticated;

-- Point every stored function at the table. They differ only by that name; search_path is empty in
-- all of them, so each reference is schema-qualified. Audit entity types stay `studio`.
DO $$
DECLARE
  v_function RECORD;
BEGIN
  FOR v_function IN
    SELECT procedure.oid
    FROM pg_catalog.pg_proc AS procedure
    JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = procedure.pronamespace
    WHERE namespace.nspname IN ('public', 'private')
      AND procedure.prosrc ~ '\mpublic\.studios\M'
  LOOP
    EXECUTE pg_catalog.regexp_replace(
      pg_catalog.pg_get_functiondef(v_function.oid), '\mpublic\.studios\M', 'public.companies', 'g'
    );
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc AS procedure
    JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = procedure.pronamespace
    WHERE namespace.nspname IN ('public', 'private') AND procedure.prosrc ~ '\mstudios\M\s*(AS\M|%|WHERE\M)'
  ) THEN
    RAISE EXCEPTION 'A function still reads the studios table';
  END IF;
END;
$$;

-- "Complete a studio" tasks stay about studios. Otherwise unchanged from 20261221093000.
CREATE OR REPLACE FUNCTION private.task_pool(
  p_category TEXT,
  p_user_id UUID,
  p_excluded TEXT[]
)
RETURNS TEXT[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  pool TEXT[];
  sample_start BIGINT;
BEGIN
  IF p_category = 'enrich_voice_actor' THEN
    SELECT array_agg(p.id::TEXT ORDER BY - ln(random()) / p.weight) INTO pool
    FROM (
      SELECT va.id, GREATEST(COALESCE(works.work_count, 0), 1)::DOUBLE PRECISION AS weight
      FROM public.voice_actors AS va
      LEFT JOIN (
        SELECT w.voice_actor_id, count(*) AS work_count
        FROM public.work AS w WHERE w.voice_actor_id IS NOT NULL GROUP BY w.voice_actor_id
      ) AS works ON works.voice_actor_id = va.id
      WHERE (va.profile_picture IS NULL OR va.nationality IS NULL
          OR va.date_of_birth IS NULL OR va.bio IS NULL)
        AND NOT ((p_category || ':' || va.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = va.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY COALESCE(works.work_count, 0) DESC, va.id
      LIMIT 200
    ) AS p;

  ELSIF p_category = 'enrich_studio' THEN
    SELECT array_agg(p.id::TEXT ORDER BY random()) INTO pool
    FROM (
      SELECT s.id FROM public.companies AS s
      WHERE 'studio' = ANY (s.roles) AND (s.logo_url IS NULL OR s.country IS NULL OR s.city IS NULL OR s.website_url IS NULL)
        AND NOT ((p_category || ':' || s.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = s.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY random() LIMIT 200
    ) AS p;

  ELSIF p_category = 'assign_project_studio' THEN
    SELECT array_agg(p.id::TEXT ORDER BY - ln(random()) / p.weight) INTO pool
    FROM (
      SELECT dp.id, GREATEST(COALESCE(works.work_count, 0), 1)::DOUBLE PRECISION AS weight
      FROM public.dubbing_projects AS dp
      LEFT JOIN (
        SELECT w.dubbing_project_id, count(*) AS work_count
        FROM public.work AS w GROUP BY w.dubbing_project_id
      ) AS works ON works.dubbing_project_id = dp.id
      WHERE dp.studio_id IS NULL
        AND NOT ((p_category || ':' || dp.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = dp.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY COALESCE(works.work_count, 0) DESC, dp.id
      LIMIT 200
    ) AS p;

  ELSIF p_category = 'localize_character' THEN
    SELECT array_agg(p.id::TEXT ORDER BY - ln(random()) / p.weight) INTO pool
    FROM (
      SELECT c.id, GREATEST(COALESCE(links.link_count, 0), 1)::DOUBLE PRECISION AS weight
      FROM public.characters AS c
      LEFT JOIN (
        SELECT linked.character_id, count(*) AS link_count
        FROM (
          SELECT character_id FROM public.movie_characters
          UNION ALL SELECT character_id FROM public.show_characters
          UNION ALL SELECT character_id FROM public.game_characters
        ) AS linked
        WHERE linked.character_id IS NOT NULL GROUP BY linked.character_id
      ) AS links ON links.character_id = c.id
      WHERE (c.localized_names IS NULL OR c.localized_names = '{}'::JSONB)
        AND NOT ((p_category || ':' || c.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = c.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY COALESCE(links.link_count, 0) DESC, c.id
      LIMIT 200
    ) AS p;

  ELSIF p_category = 'match_external_id' THEN
    SELECT array_agg(p.id::TEXT ORDER BY - ln(random()) / p.weight) INTO pool
    FROM (
      SELECT va.id, GREATEST(COALESCE(works.work_count, 0), 1)::DOUBLE PRECISION AS weight
      FROM public.voice_actors AS va
      LEFT JOIN (
        SELECT w.voice_actor_id, count(*) AS work_count
        FROM public.work AS w WHERE w.voice_actor_id IS NOT NULL GROUP BY w.voice_actor_id
      ) AS works ON works.voice_actor_id = va.id
      WHERE va.tmdb_id IS NULL AND va.wikidata_id IS NULL
        AND NOT ((p_category || ':' || va.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = va.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY COALESCE(works.work_count, 0) DESC, va.id
      LIMIT 200
    ) AS p;

  ELSIF p_category = 'review_wikipedia_credit' THEN
    SELECT array_agg(p.id::TEXT ORDER BY random()) INTO pool
    FROM (
      SELECT r.id FROM public.wikipedia_credit_review AS r
      WHERE r.resolved_at IS NULL
        AND NOT ((p_category || ':' || r.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_decisions AS d
          WHERE d.category = p_category AND d.entity_id = r.id::TEXT)
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_votes AS v
          WHERE v.category = p_category AND v.entity_id = r.id::TEXT AND v.user_id = p_user_id)
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = r.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY random() LIMIT 200
    ) AS p;

  ELSIF p_category = 'confirm_work_credit' THEN
    -- 124k rows wait for review: start from a random primary key instead of sorting them all.
    SELECT floor(random() * COALESCE(max(w.id), 1))::BIGINT INTO sample_start FROM public.work AS w;
    SELECT array_agg(p.id::TEXT ORDER BY random()) INTO pool
    FROM (
      SELECT w.id FROM public.work AS w
      WHERE w.reviewed_status = 'waiting' AND w.voice_actor_id IS NOT NULL
        AND COALESCE(w.movie_character_id, w.show_character_id, w.game_character_id) IS NOT NULL
        AND w.id >= sample_start
        AND NOT ((p_category || ':' || w.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_decisions AS d
          WHERE d.category = p_category AND d.entity_id = w.id::TEXT)
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_votes AS v
          WHERE v.category = p_category AND v.entity_id = w.id::TEXT AND v.user_id = p_user_id)
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = w.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY w.id LIMIT 200
    ) AS p;
    IF pool IS NULL THEN
      SELECT array_agg(p.id::TEXT ORDER BY random()) INTO pool
      FROM (
        SELECT w.id FROM public.work AS w
        WHERE w.reviewed_status = 'waiting' AND w.voice_actor_id IS NOT NULL
        AND COALESCE(w.movie_character_id, w.show_character_id, w.game_character_id) IS NOT NULL
          AND w.id < sample_start
          AND NOT ((p_category || ':' || w.id::TEXT) = ANY (p_excluded))
          AND NOT EXISTS (
            SELECT 1 FROM public.contribution_decisions AS d
            WHERE d.category = p_category AND d.entity_id = w.id::TEXT)
          AND NOT EXISTS (
            SELECT 1 FROM public.contribution_votes AS v
            WHERE v.category = p_category AND v.entity_id = w.id::TEXT AND v.user_id = p_user_id)
          AND NOT EXISTS (
            SELECT 1 FROM public.gamification_task_locks AS l
            WHERE l.category = p_category AND l.entity_id = w.id::TEXT
              AND l.expires_at > clock_timestamp())
        ORDER BY w.id LIMIT 200
      ) AS p;
    END IF;

  ELSIF p_category = 'report_duplicate_actor' THEN
    -- Profiles that only differ by case or accents, as 'smaller_id:larger_id'.
    SELECT array_agg(p.pair_id ORDER BY random()) INTO pool
    FROM (
      SELECT pairs.pair_id
      FROM (
        SELECT g.ids[i]::TEXT || ':' || g.ids[j]::TEXT AS pair_id
        FROM (
          SELECT array_agg(va.id ORDER BY va.id) AS ids
          FROM public.voice_actors AS va
          GROUP BY public.unaccent(lower(btrim(va.firstname) || ' ' || btrim(va.lastname)))
          HAVING count(*) > 1
        ) AS g
        CROSS JOIN LATERAL generate_subscripts(g.ids, 1) AS i
        CROSS JOIN LATERAL generate_subscripts(g.ids, 1) AS j
        WHERE i < j
      ) AS pairs
      WHERE NOT ((p_category || ':' || pairs.pair_id) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_decisions AS d
          WHERE d.category = p_category AND d.entity_id = pairs.pair_id)
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_votes AS v
          WHERE v.category = p_category AND v.entity_id = pairs.pair_id AND v.user_id = p_user_id)
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = pairs.pair_id
            AND l.expires_at > clock_timestamp())
      ORDER BY random() LIMIT 200
    ) AS p;

  ELSIF p_category = 'confirm_external_id' THEN
    SELECT array_agg(p.id::TEXT ORDER BY random()) INTO pool
    FROM (
      SELECT pr.id FROM public.contribution_external_id_proposals AS pr
      WHERE pr.proposed_by <> p_user_id
        AND NOT ((p_category || ':' || pr.id::TEXT) = ANY (p_excluded))
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_decisions AS d
          WHERE d.category = p_category AND d.entity_id = pr.id::TEXT)
        AND NOT EXISTS (
          SELECT 1 FROM public.contribution_votes AS v
          WHERE v.category = p_category AND v.entity_id = pr.id::TEXT AND v.user_id = p_user_id)
        AND NOT EXISTS (
          SELECT 1 FROM public.gamification_task_locks AS l
          WHERE l.category = p_category AND l.entity_id = pr.id::TEXT
            AND l.expires_at > clock_timestamp())
      ORDER BY random() LIMIT 200
    ) AS p;
  END IF;

  RETURN pool;
END;
$$;

CREATE OR REPLACE FUNCTION private.task_json(p_category TEXT, p_entity_id TEXT, p_lock BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  numeric_id BIGINT;
  uuid_id UUID;
  task JSONB;
BEGIN
  IF p_category IN ('enrich_voice_actor', 'enrich_studio', 'assign_project_studio',
      'match_external_id', 'review_wikipedia_credit', 'confirm_work_credit',
      'confirm_external_id') THEN
    IF p_entity_id !~ '^[1-9][0-9]{0,18}$'
      OR p_entity_id::NUMERIC > 9223372036854775807::NUMERIC THEN
      RETURN NULL;
    END IF;
    numeric_id := p_entity_id::BIGINT;
  ELSIF p_category = 'localize_character' THEN
    IF p_entity_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN NULL;
    END IF;
    uuid_id := p_entity_id::UUID;
  END IF;

  IF p_category = 'enrich_voice_actor' THEN
    IF p_lock THEN
      SELECT to_jsonb(va) INTO task FROM public.voice_actors AS va
      WHERE va.id = numeric_id
        AND (va.profile_picture IS NULL OR va.nationality IS NULL
          OR va.date_of_birth IS NULL OR va.bio IS NULL)
      FOR UPDATE OF va SKIP LOCKED;
    ELSE
      SELECT to_jsonb(va) INTO task FROM public.voice_actors AS va
      WHERE va.id = numeric_id
        AND (va.profile_picture IS NULL OR va.nationality IS NULL
          OR va.date_of_birth IS NULL OR va.bio IS NULL);
    END IF;

  ELSIF p_category = 'enrich_studio' THEN
    IF p_lock THEN
      SELECT to_jsonb(s) INTO task FROM public.companies AS s
      WHERE s.id = numeric_id AND 'studio' = ANY (s.roles)
        AND (s.logo_url IS NULL OR s.country IS NULL OR s.city IS NULL OR s.website_url IS NULL)
      FOR UPDATE OF s SKIP LOCKED;
    ELSE
      SELECT to_jsonb(s) INTO task FROM public.companies AS s
      WHERE s.id = numeric_id AND 'studio' = ANY (s.roles)
        AND (s.logo_url IS NULL OR s.country IS NULL OR s.city IS NULL OR s.website_url IS NULL);
    END IF;

  ELSIF p_category = 'assign_project_studio' THEN
    SELECT jsonb_build_object(
      'id', dp.id, 'language', dp.language, 'media_kind', m.kind,
      'media_content_id', m.content_id,
      'work_count', (SELECT count(*) FROM public.work AS w WHERE w.dubbing_project_id = dp.id))
    INTO task
    FROM public.dubbing_projects AS dp
    JOIN public.media AS m ON m.id = dp.media_id
    WHERE dp.id = numeric_id AND dp.studio_id IS NULL;

  ELSIF p_category = 'localize_character' THEN
    SELECT jsonb_build_object(
      'id', c.id, 'name', c.name,
      'appearances', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('media_kind', a.kind, 'media_content_id', a.content_id))
        FROM (
          SELECT m.kind, m.content_id
          FROM (
            SELECT media_id FROM public.movie_characters WHERE character_id = c.id
            UNION ALL SELECT media_id FROM public.show_characters WHERE character_id = c.id
            UNION ALL SELECT media_id FROM public.game_characters WHERE character_id = c.id
          ) AS linked
          JOIN public.media AS m ON m.id = linked.media_id
          LIMIT 3
        ) AS a), '[]'::JSONB))
    INTO task
    FROM public.characters AS c
    WHERE c.id = uuid_id AND (c.localized_names IS NULL OR c.localized_names = '{}'::JSONB);

  ELSIF p_category = 'match_external_id' THEN
    SELECT jsonb_build_object('id', va.id, 'firstname', va.firstname, 'lastname', va.lastname,
      'work_count', (SELECT count(*) FROM public.work AS w WHERE w.voice_actor_id = va.id))
    INTO task
    FROM public.voice_actors AS va
    WHERE va.id = numeric_id AND va.tmdb_id IS NULL AND va.wikidata_id IS NULL;

  ELSIF p_category = 'review_wikipedia_credit' THEN
    SELECT jsonb_build_object(
      'id', r.id, 'content_type', r.content_type, 'content_id', r.content_id,
      'language', r.language, 'evidence', r.evidence,
      'roles', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', roles.id, 'name', roles.name) ORDER BY roles.name)
        FROM (
          SELECT mc.id, mc.name FROM public.movie_characters AS mc
          WHERE r.content_type = 'movie' AND mc.media_id = m.id
          UNION ALL
          SELECT sc.id, sc.name FROM public.show_characters AS sc
          WHERE r.content_type = 'tv' AND sc.media_id = m.id
          UNION ALL
          SELECT gc.id, gc.name FROM public.game_characters AS gc
          WHERE r.content_type = 'video_game' AND gc.media_id = m.id
          LIMIT 100
        ) AS roles), '[]'::JSONB))
    INTO task
    FROM public.wikipedia_credit_review AS r
    LEFT JOIN public.media AS m ON m.kind = r.content_type AND m.content_id = r.content_id
    WHERE r.id = numeric_id AND r.resolved_at IS NULL;

  ELSIF p_category = 'confirm_work_credit' THEN
    SELECT jsonb_build_object(
      'id', w.id, 'language', dp.language, 'media_kind', m.kind, 'media_content_id', m.content_id,
      'actor', jsonb_build_object('id', va.id, 'firstname', va.firstname, 'lastname', va.lastname),
      'role', COALESCE(mc.name, sc.name, gc.name))
    INTO task
    FROM public.work AS w
    JOIN public.voice_actors AS va ON va.id = w.voice_actor_id
    JOIN public.dubbing_projects AS dp ON dp.id = w.dubbing_project_id
    JOIN public.media AS m ON m.id = dp.media_id
    LEFT JOIN public.movie_characters AS mc ON mc.id = w.movie_character_id
    LEFT JOIN public.show_characters AS sc ON sc.id = w.show_character_id
    LEFT JOIN public.game_characters AS gc ON gc.id = w.game_character_id
    WHERE w.id = numeric_id AND w.reviewed_status = 'waiting'
      AND COALESCE(w.movie_character_id, w.show_character_id, w.game_character_id) IS NOT NULL;

  ELSIF p_category = 'report_duplicate_actor' THEN
    IF p_entity_id !~ '^[1-9][0-9]{0,17}:[1-9][0-9]{0,17}$' THEN
      RETURN NULL;
    END IF;
    SELECT jsonb_build_object('id', p_entity_id, 'actors', jsonb_agg(
      jsonb_build_object('id', va.id, 'firstname', va.firstname, 'lastname', va.lastname,
        'tmdb_id', va.tmdb_id, 'wikidata_id', va.wikidata_id, 'nationality', va.nationality,
        'date_of_birth', va.date_of_birth,
        'work_count', (SELECT count(*) FROM public.work AS w WHERE w.voice_actor_id = va.id))
      ORDER BY va.id))
    INTO task
    FROM public.voice_actors AS va
    WHERE va.id IN (split_part(p_entity_id, ':', 1)::BIGINT, split_part(p_entity_id, ':', 2)::BIGINT)
    HAVING count(*) = 2;

  ELSIF p_category = 'confirm_external_id' THEN
    SELECT jsonb_build_object(
      'id', pr.id, 'field', pr.field, 'value', pr.value, 'found_name', pr.found_name,
      'actor', jsonb_build_object('id', va.id, 'firstname', va.firstname, 'lastname', va.lastname))
    INTO task
    FROM public.contribution_external_id_proposals AS pr
    JOIN public.voice_actors AS va ON va.id = pr.voice_actor_id
    WHERE pr.id = numeric_id
      AND NOT EXISTS (
        SELECT 1 FROM public.contribution_decisions AS d
        WHERE d.category = p_category AND d.entity_id = pr.id::TEXT);
  END IF;

  RETURN task;
END;
$$;

-- The one audited write path for a company now takes roles too, in the same transaction, version
-- check and replay receipt as the other fields; api_create_studio and api_update_studio pass them
-- through. Signed-in sessions get no direct grant on the column, so this is how roles change.
CREATE OR REPLACE FUNCTION public.controlled_save_studio(p_actor_id uuid, p_studio_id bigint, p_expected_updated_at timestamp without time zone, p_request_id uuid, p_updates jsonb)
 RETURNS TABLE(studio_id bigint, audit_log_id uuid, replayed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor_metadata JSONB;
  v_can_edit_logo BOOLEAN;
  v_prior_skip_audit TEXT;
  v_key TEXT;
  v_value JSONB;
  v_url TEXT;
  v_studio public.companies%ROWTYPE;
  v_original_studio public.companies%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_fingerprint TEXT;
  v_previous JSONB := '{}'::JSONB;
  v_new JSONB := '{}'::JSONB;
  v_old_value JSONB;
  v_new_value JSONB;
  v_changed_fields TEXT[] := ARRAY[]::TEXT[];
  v_action TEXT;
  v_audit_id UUID;
BEGIN
  IF p_actor_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'A verified actor and request id are required' USING ERRCODE = '28000';
  END IF;

  SELECT users.raw_app_meta_data
  INTO v_actor_metadata
  FROM auth.users AS users
  WHERE users.id = p_actor_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The authenticated actor does not exist' USING ERRCODE = '28000';
  END IF;

  v_can_edit_logo := COALESCE(v_actor_metadata ->> 'role' IN ('admin', 'editor'), FALSE);
  PERFORM private.assert_contributor(p_actor_id);

  IF p_updates IS NULL OR jsonb_typeof(p_updates) <> 'object'
     OR p_updates = '{}'::JSONB THEN
    RAISE EXCEPTION 'Studio updates must be a non-empty object' USING ERRCODE = '22023';
  END IF;

  -- Roles are stored sorted and without duplicates, so equal sets compare and replay as equal.
  IF p_updates ? 'roles' THEN
    IF jsonb_typeof(p_updates -> 'roles') <> 'array'
       OR p_updates -> 'roles' = '[]'::JSONB
       OR NOT p_updates -> 'roles' <@ '["studio", "manufacturer", "publisher"]'::JSONB THEN
      RAISE EXCEPTION 'Company roles are invalid' USING ERRCODE = '22023';
    END IF;
    p_updates := jsonb_set(p_updates, '{roles}', (
      SELECT jsonb_agg(DISTINCT entry.value ORDER BY entry.value)
      FROM jsonb_array_elements(p_updates -> 'roles') AS entry
    ));
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_object_keys(p_updates) AS fields(field_name)
    WHERE field_name <> ALL (ARRAY[
      'name', 'description', 'country', 'city', 'website_url',
      'logo_url', 'social_media_links', 'roles'
    ]::TEXT[])
  ) THEN
    RAISE EXCEPTION 'Studio update contains a protected or unknown field' USING ERRCODE = '22023';
  END IF;

  FOR v_key, v_value IN SELECT fields.key, fields.value FROM jsonb_each(p_updates) AS fields
  LOOP
    IF v_key = 'roles' THEN
      CONTINUE;
    ELSIF v_key = 'social_media_links' THEN
      IF jsonb_typeof(v_value) <> 'object' THEN
        RAISE EXCEPTION 'social_media_links must be an object' USING ERRCODE = '22023';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM jsonb_each(v_value) AS socials(key, value)
        WHERE socials.key <> ALL (ARRAY['twitter', 'instagram', 'tiktok', 'facebook']::TEXT[])
           OR jsonb_typeof(socials.value) NOT IN ('string', 'null')
           OR (jsonb_typeof(socials.value) = 'string' AND (
             length(socials.value #>> '{}') > 2048
             OR socials.value #>> '{}' !~* '^https?://[^[:space:]]+$'
             OR socials.value #>> '{}' ~* '^https?://[^/]*@'
           ))
      ) THEN
        RAISE EXCEPTION 'social_media_links contains an invalid field or URL' USING ERRCODE = '22023';
      END IF;
    ELSE
      IF jsonb_typeof(v_value) NOT IN ('string', 'null') THEN
        RAISE EXCEPTION '% must be a string or null', v_key USING ERRCODE = '22023';
      END IF;

      IF v_key = 'name' AND (
        jsonb_typeof(v_value) <> 'string'
        OR length(btrim(p_updates ->> v_key)) NOT BETWEEN 1 AND 200
      ) THEN
        RAISE EXCEPTION 'name must contain 1 to 200 characters' USING ERRCODE = '22023';
      END IF;

      IF v_key = 'description' AND v_value <> 'null'::JSONB AND length(p_updates ->> v_key) > 10000 THEN
        RAISE EXCEPTION 'description is too long' USING ERRCODE = '22023';
      END IF;

      IF v_key = 'country' AND v_value <> 'null'::JSONB AND length(p_updates ->> v_key) > 100 THEN
        RAISE EXCEPTION 'country is too long' USING ERRCODE = '22023';
      END IF;

      IF v_key = 'city' AND v_value <> 'null'::JSONB AND length(p_updates ->> v_key) > 200 THEN
        RAISE EXCEPTION 'city is too long' USING ERRCODE = '22023';
      END IF;

      IF v_key IN ('website_url', 'logo_url') AND v_value <> 'null'::JSONB THEN
        v_url := p_updates ->> v_key;
        IF length(v_url) > 2048 OR v_url !~* '^https?://[^[:space:]]+$'
           OR v_url ~* '^https?://[^/]*@' THEN
          RAISE EXCEPTION '% must be an absolute HTTP(S) URL', v_key USING ERRCODE = '22023';
        END IF;
      END IF;

    END IF;
  END LOOP;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  v_fingerprint := md5(COALESCE(p_studio_id::TEXT, 'create') || ':' || p_updates::TEXT);

  SELECT audit.*
  INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id
    AND audit.request_id = p_request_id;

  IF FOUND THEN
    IF v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used with different studio data' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT v_existing_audit.entity_id::BIGINT, v_existing_audit.id, TRUE;
    RETURN;
  END IF;

  IF p_studio_id IS NULL THEN
    IF NOT (p_updates ? 'name') THEN
      RAISE EXCEPTION 'name is required when creating a studio' USING ERRCODE = '22023';
    END IF;
    IF p_updates ? 'logo_url'
       AND p_updates -> 'logo_url' <> 'null'::JSONB
       AND NOT v_can_edit_logo THEN
      RAISE EXCEPTION 'Only an admin or editor can change a studio logo' USING ERRCODE = '42501';
    END IF;
    IF p_updates ? 'roles' AND p_updates -> 'roles' <> '["studio"]'::JSONB AND NOT v_can_edit_logo THEN
      RAISE EXCEPTION 'Only an admin or editor can set company roles' USING ERRCODE = '42501';
    END IF;

    v_prior_skip_audit := current_setting('app.skip_studio_audit', TRUE);
    PERFORM set_config('app.skip_studio_audit', 'true', TRUE);

    INSERT INTO public.companies (
      name, description, country, city, website_url, logo_url, social_media_links, roles
    ) VALUES (
      btrim(p_updates ->> 'name'),
      CASE WHEN p_updates ? 'description' THEN p_updates ->> 'description' END,
      CASE WHEN p_updates ? 'country' THEN p_updates ->> 'country' END,
      CASE WHEN p_updates ? 'city' THEN p_updates ->> 'city' END,
      CASE WHEN p_updates ? 'website_url' THEN p_updates ->> 'website_url' END,
      CASE WHEN p_updates ? 'logo_url' THEN p_updates ->> 'logo_url' END,
      CASE WHEN p_updates ? 'social_media_links' THEN p_updates -> 'social_media_links' END,
      CASE WHEN p_updates ? 'roles'
        THEN ARRAY(SELECT jsonb_array_elements_text(p_updates -> 'roles'))
        ELSE ARRAY['studio'] END
    ) RETURNING * INTO v_studio;
    PERFORM set_config('app.skip_studio_audit', COALESCE(v_prior_skip_audit, 'false'), TRUE);

    v_action := 'create';
    v_new := to_jsonb(v_studio);
    SELECT array_agg(fields.key ORDER BY fields.key)
    INTO v_changed_fields
    FROM jsonb_object_keys(v_new) AS fields(key);
  ELSE
    SELECT studio.* INTO v_studio
    FROM public.companies AS studio
    WHERE studio.id = p_studio_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Studio not found' USING ERRCODE = 'P0002';
    END IF;

    IF p_expected_updated_at IS NULL THEN
      RAISE EXCEPTION 'An expected studio version is required' USING ERRCODE = '22023';
    END IF;

    IF v_studio.updated_at IS DISTINCT FROM p_expected_updated_at THEN
      RAISE EXCEPTION 'Studio changed since it was loaded' USING ERRCODE = 'PT409';
    END IF;

    v_original_studio := v_studio;
    FOR v_key IN SELECT fields.key FROM jsonb_object_keys(p_updates) AS fields(key)
    LOOP
      v_old_value := to_jsonb(v_original_studio) -> v_key;
      v_new_value := CASE
        WHEN v_key = 'social_media_links' THEN
          COALESCE(NULLIF(v_old_value, 'null'::JSONB), '{}'::JSONB) || (p_updates -> v_key)
        WHEN v_key = 'name' THEN to_jsonb(btrim(p_updates ->> v_key))
        ELSE p_updates -> v_key
      END;
      IF v_key = 'logo_url'
         AND v_old_value IS DISTINCT FROM v_new_value
         AND NOT v_can_edit_logo THEN
        RAISE EXCEPTION 'Only an admin or editor can change a studio logo' USING ERRCODE = '42501';
      END IF;
      IF v_key = 'roles'
         AND v_old_value IS DISTINCT FROM v_new_value
         AND NOT v_can_edit_logo THEN
        RAISE EXCEPTION 'Only an admin or editor can set company roles' USING ERRCODE = '42501';
      END IF;
      IF v_old_value IS DISTINCT FROM v_new_value THEN
        v_previous := v_previous || jsonb_build_object(v_key, v_old_value);
        v_new := v_new || jsonb_build_object(v_key, v_new_value);
        v_changed_fields := array_append(v_changed_fields, v_key);
      END IF;
    END LOOP;

    IF cardinality(v_changed_fields) > 0 THEN
      v_prior_skip_audit := current_setting('app.skip_studio_audit', TRUE);
      PERFORM set_config('app.skip_studio_audit', 'true', TRUE);

      UPDATE public.companies AS studio
      SET name = CASE WHEN p_updates ? 'name' THEN btrim(p_updates ->> 'name') ELSE studio.name END,
          description = CASE WHEN p_updates ? 'description' THEN p_updates ->> 'description' ELSE studio.description END,
          country = CASE WHEN p_updates ? 'country' THEN p_updates ->> 'country' ELSE studio.country END,
          city = CASE WHEN p_updates ? 'city' THEN p_updates ->> 'city' ELSE studio.city END,
          website_url = CASE WHEN p_updates ? 'website_url' THEN p_updates ->> 'website_url' ELSE studio.website_url END,
          logo_url = CASE WHEN p_updates ? 'logo_url' THEN p_updates ->> 'logo_url' ELSE studio.logo_url END,
          social_media_links = CASE
            WHEN p_updates ? 'social_media_links' THEN
              COALESCE(NULLIF(studio.social_media_links, 'null'::JSONB), '{}'::JSONB)
                || (p_updates -> 'social_media_links')
            ELSE studio.social_media_links
          END,
          roles = CASE WHEN p_updates ? 'roles'
            THEN ARRAY(SELECT jsonb_array_elements_text(p_updates -> 'roles'))
            ELSE studio.roles END,
          updated_at = clock_timestamp()
      WHERE studio.id = p_studio_id
      RETURNING studio.* INTO v_studio;
      PERFORM set_config('app.skip_studio_audit', COALESCE(v_prior_skip_audit, 'false'), TRUE);
      v_action := 'update';
      v_new := '{}'::JSONB;
      FOREACH v_key IN ARRAY v_changed_fields
      LOOP
        v_new := v_new || jsonb_build_object(v_key, to_jsonb(v_studio) -> v_key);
      END LOOP;
    ELSE
      v_action := 'noop';
    END IF;
  END IF;

  INSERT INTO public.audit_logs (
    user_id, entity_type, entity_id, action, previous_value, new_value,
    changed_fields, request_id, request_fingerprint, metadata
  ) VALUES (
    p_actor_id,
    'studio',
    v_studio.id::TEXT,
    v_action,
    v_previous,
    v_new,
    v_changed_fields,
    p_request_id,
    v_fingerprint,
    jsonb_build_object('source', '/api/save-studio', 'operation', v_action)
  ) RETURNING id INTO v_audit_id;

  IF v_audit_id IS NULL THEN
    RAISE EXCEPTION 'Studio write could not create its audit event';
  END IF;

  RETURN QUERY SELECT v_studio.id, v_audit_id, FALSE;
END;
$function$;

-- Scopes for the company routes. Tokens that may write studios may write companies.
ALTER TABLE public.api_tokens DROP CONSTRAINT api_tokens_scopes_check;
ALTER TABLE public.api_tokens ADD CONSTRAINT api_tokens_scopes_check CHECK (
  cardinality(scopes) > 0
  AND scopes <@ ARRAY[
    'voice-actors:read', 'voice-actors:create', 'voice-actors:update', 'voice-actors:merge',
    'projects:create', 'casting:contribute', 'credits:read', 'credits:create', 'credits:update', 'credits:merge', 'credits:delete',
    'characters:read', 'characters:create', 'characters:update',
    'studios:create', 'studios:update', 'companies:create', 'companies:update'
  ]::text[]
);
UPDATE public.api_tokens SET scopes = scopes || ARRAY['companies:create']::text[]
WHERE 'studios:create' = ANY (scopes) AND NOT trusted_issued;
UPDATE public.api_tokens SET scopes = scopes || ARRAY['companies:update']::text[]
WHERE 'studios:update' = ANY (scopes) AND NOT trusted_issued;

NOTIFY pgrst, 'reload schema';
