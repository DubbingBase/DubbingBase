\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  target bigint;
  name_match bigint;
  homonym bigint;
  different_birth_date bigint;
  undated_bridge bigint;
  external_match bigint;
  transitive_match bigint;
  result jsonb;
  admin_groups jsonb;
BEGIN
  INSERT INTO public.voice_actors (id, firstname, lastname, tmdb_id, wikidata_id, date_of_birth)
  VALUES (2147484500, 'Sam', 'Candidate', 2147484600, 'Q49500001', '1980-04-04') RETURNING id INTO target;
  INSERT INTO public.voice_actors (firstname, lastname, date_of_birth)
  VALUES ('Sam Alex', 'Candidate', '1980-04-04') RETURNING id INTO name_match;
  INSERT INTO public.voice_actors (firstname, lastname, wikidata_id, date_of_birth)
  VALUES ('Sám', 'Candidate', 'Q49500002', '1980-04-04') RETURNING id INTO homonym;
  INSERT INTO public.voice_actors (firstname, lastname, tmdb_id, wikidata_id, date_of_birth)
  VALUES ('Sàm', 'Candidate', 2147484600, 'Q49500001', '1984-05-05') RETURNING id INTO different_birth_date;
  INSERT INTO public.voice_actors (firstname, lastname)
  VALUES ('Sâm', 'Candidate') RETURNING id INTO undated_bridge;
  INSERT INTO public.voice_actors (firstname, lastname, tmdb_id)
  VALUES ('Unrelated', 'Spelling', 2147484600) RETURNING id INTO external_match;
  INSERT INTO public.voice_actors (firstname, lastname)
  VALUES ('Alex', 'Candidate') RETURNING id INTO transitive_match;

  result := public.find_voice_actor_duplicate_candidates(target, 10);
  IF jsonb_array_length(result -> 'candidates') <> 4
    OR NOT result -> 'candidates' @> jsonb_build_array(
      jsonb_build_object('id', name_match, 'matches', jsonb_build_array('overlapping_name', 'date_of_birth')),
      jsonb_build_object('id', homonym, 'matches', jsonb_build_array('same_normalized_name', 'date_of_birth'),
        'conflicts', jsonb_build_array('wikidata_id')),
      jsonb_build_object('id', external_match, 'matches', jsonb_build_array('tmdb_id')),
      jsonb_build_object('id', undated_bridge, 'matches', jsonb_build_array('same_normalized_name'))
    )
    OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(result -> 'candidates') AS candidate
      WHERE (candidate ->> 'id')::bigint IN (transitive_match, different_birth_date)
    ) THEN
    RAISE EXCEPTION 'candidate evidence or direct matching is incorrect: %', result;
  END IF;

  result := public.find_voice_actor_duplicate_candidates(target, 1);
  IF result ->> 'truncated' <> 'true' OR jsonb_array_length(result -> 'candidates') <> 1
    OR (result -> 'candidates' -> 0 ->> 'id')::bigint <> external_match THEN
    RAISE EXCEPTION 'bounded candidates failed to prioritize matching IDs: %', result;
  END IF;

  result := public.find_voice_actor_duplicate_candidates(different_birth_date, 10);
  IF result -> 'candidates' @> jsonb_build_array(jsonb_build_object('id', target)) THEN
    RAISE EXCEPTION 'a conflicting known birth date matched in the reverse direction';
  END IF;

  admin_groups := public.find_duplicate_voice_actors_rpc()::jsonb;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(admin_groups) AS group_data
    WHERE group_data -> 'actors' @> jsonb_build_array(jsonb_build_object('id', target),
      jsonb_build_object('id', different_birth_date))
  ) THEN
    RAISE EXCEPTION 'an undated profile joined incompatible birth dates in the admin scan';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(admin_groups) AS group_data
    WHERE group_data -> 'actors' @> jsonb_build_array(jsonb_build_object('id', target),
      jsonb_build_object('id', external_match))
  ) OR NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(admin_groups) AS group_data
    WHERE group_data -> 'actors' @> jsonb_build_array(jsonb_build_object('id', different_birth_date),
      jsonb_build_object('id', undated_bridge))
  ) THEN
    RAISE EXCEPTION 'the admin scanner lost eligible API matches';
  END IF;

  IF has_function_privilege('authenticated', 'public.find_voice_actor_duplicate_candidates(bigint,integer)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.find_voice_actor_duplicate_candidates(bigint,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'unscoped roles can run candidate lookup directly';
  END IF;
END;
$$;

ROLLBACK;
