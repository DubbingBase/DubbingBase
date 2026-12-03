\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  target bigint;
  name_match bigint;
  external_match bigint;
  transitive_match bigint;
  result jsonb;
BEGIN
  INSERT INTO public.voice_actors (id, firstname, lastname, tmdb_id, wikidata_id, date_of_birth)
  VALUES (2147484500, 'Sam', 'Candidate', 2147484600, 'Q49500001', '1980-04-04') RETURNING id INTO target;
  INSERT INTO public.voice_actors (firstname, lastname, date_of_birth)
  VALUES ('Sam Alex', 'Candidate', '1980-04-04') RETURNING id INTO name_match;
  INSERT INTO public.voice_actors (firstname, lastname, tmdb_id)
  VALUES ('Unrelated', 'Spelling', 2147484600) RETURNING id INTO external_match;
  INSERT INTO public.voice_actors (firstname, lastname)
  VALUES ('Alex', 'Candidate') RETURNING id INTO transitive_match;

  result := public.find_voice_actor_duplicate_candidates(target, 10);
  IF jsonb_array_length(result -> 'candidates') <> 2
    OR NOT result -> 'candidates' @> jsonb_build_array(
      jsonb_build_object('id', name_match, 'matches', jsonb_build_array('overlapping_name', 'date_of_birth'),
        'conflicts', '[]'::jsonb),
      jsonb_build_object('id', external_match, 'matches', jsonb_build_array('tmdb_id'), 'conflicts', '[]'::jsonb)
    ) THEN
    RAISE EXCEPTION 'candidate evidence or direct matching is incorrect: %', result;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM json_array_elements(public.find_duplicate_voice_actors_rpc()) AS group_data
    WHERE (group_data -> 'actors')::jsonb @> jsonb_build_array(jsonb_build_object('id', target),
      jsonb_build_object('id', external_match))
  ) THEN
    RAISE EXCEPTION 'the admin scanner missed the external ID match';
  END IF;

  result := public.find_voice_actor_duplicate_candidates(target, 1);
  IF result ->> 'truncated' <> 'true' OR jsonb_array_length(result -> 'candidates') <> 1
    OR (result -> 'candidates' -> 0 ->> 'id')::bigint <> external_match THEN
    RAISE EXCEPTION 'bounded candidates failed to prioritize matching IDs: %', result;
  END IF;

  IF has_function_privilege('authenticated', 'public.find_voice_actor_duplicate_candidates(bigint,integer)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.find_voice_actor_duplicate_candidates(bigint,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'unscoped roles can run candidate lookup directly';
  END IF;
END;
$$;

DO $$
DECLARE
  fixture record;
  first_profile bigint;
  second_profile bigint;
  incomplete_profile bigint;
  admin_groups jsonb;
BEGIN
  FOR fixture IN SELECT * FROM (VALUES
    ('Birth', 2147484610::bigint, 2147484610::bigint, 'Q49500010', 'Q49500010', DATE '1980-04-04', DATE '1984-05-05'),
    ('Tmdb', 2147484620, 2147484621, 'Q49500020', 'Q49500020', DATE '1980-04-04', DATE '1980-04-04'),
    ('Wikidata', 2147484630, 2147484630, 'Q49500030', 'Q49500031', DATE '1980-04-04', DATE '1980-04-04')
  ) AS cases(label, first_tmdb, second_tmdb, first_wikidata, second_wikidata, first_date, second_date)
  LOOP
    INSERT INTO public.voice_actors (firstname, lastname, tmdb_id, wikidata_id, date_of_birth)
    VALUES ('Sam', fixture.label, fixture.first_tmdb, fixture.first_wikidata, fixture.first_date)
    RETURNING id INTO first_profile;
    INSERT INTO public.voice_actors (firstname, lastname, tmdb_id, wikidata_id, date_of_birth)
    VALUES ('Sám', fixture.label, fixture.second_tmdb, fixture.second_wikidata, fixture.second_date)
    RETURNING id INTO second_profile;
    INSERT INTO public.voice_actors (firstname, lastname, wikidata_id)
    VALUES ('Sâm', fixture.label, '') RETURNING id INTO incomplete_profile;

    IF public.find_voice_actor_duplicate_candidates(first_profile, 10) -> 'candidates'
         @> jsonb_build_array(jsonb_build_object('id', second_profile))
      OR public.find_voice_actor_duplicate_candidates(second_profile, 10) -> 'candidates'
         @> jsonb_build_array(jsonb_build_object('id', first_profile)) THEN
      RAISE EXCEPTION 'the API returned a known % conflict', fixture.label;
    END IF;
    IF NOT public.find_voice_actor_duplicate_candidates(first_profile, 10) -> 'candidates'
      @> jsonb_build_array(jsonb_build_object('id', incomplete_profile, 'conflicts', '[]'::jsonb)) THEN
      RAISE EXCEPTION 'the API rejected a candidate with missing % information', fixture.label;
    END IF;

    admin_groups := public.find_duplicate_voice_actors_rpc()::jsonb;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(admin_groups) AS group_data
      WHERE group_data -> 'actors' @> jsonb_build_array(jsonb_build_object('id', first_profile),
        jsonb_build_object('id', second_profile))
    ) OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(admin_groups) AS group_data
      WHERE group_data -> 'actors' @> jsonb_build_array(jsonb_build_object('id', first_profile),
        jsonb_build_object('id', incomplete_profile))
    ) THEN
      RAISE EXCEPTION 'invalid admin grouping for % identity fields', fixture.label;
    END IF;
  END LOOP;
END;
$$;

ROLLBACK;
