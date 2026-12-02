\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  target bigint;
  name_match bigint;
  homonym bigint;
  external_match bigint;
  transitive_match bigint;
  result jsonb;
BEGIN
  INSERT INTO public.voice_actors (id, firstname, lastname, tmdb_id, wikidata_id, date_of_birth)
  VALUES (2147484500, 'Sam', 'Candidate', 2147484600, 'Q49500001', '1980-04-04') RETURNING id INTO target;
  INSERT INTO public.voice_actors (firstname, lastname, date_of_birth)
  VALUES ('Sam Alex', 'Candidate', '1980-04-04') RETURNING id INTO name_match;
  INSERT INTO public.voice_actors (firstname, lastname, wikidata_id, date_of_birth)
  VALUES ('Sám', 'Candidate', 'Q49500002', '1984-05-05') RETURNING id INTO homonym;
  INSERT INTO public.voice_actors (firstname, lastname, tmdb_id)
  VALUES ('Unrelated', 'Spelling', 2147484600) RETURNING id INTO external_match;
  INSERT INTO public.voice_actors (firstname, lastname)
  VALUES ('Alex', 'Candidate') RETURNING id INTO transitive_match;

  result := public.find_voice_actor_duplicate_candidates(target, 10);
  IF jsonb_array_length(result -> 'candidates') <> 3
    OR NOT result -> 'candidates' @> jsonb_build_array(
      jsonb_build_object('id', name_match, 'matches', jsonb_build_array('overlapping_name', 'date_of_birth')),
      jsonb_build_object('id', homonym, 'matches', jsonb_build_array('same_normalized_name'),
        'conflicts', jsonb_build_array('wikidata_id', 'date_of_birth')),
      jsonb_build_object('id', external_match, 'matches', jsonb_build_array('tmdb_id'))
    )
    OR result -> 'candidates' @> jsonb_build_array(jsonb_build_object('id', transitive_match)) THEN
    RAISE EXCEPTION 'candidate evidence or direct matching is incorrect: %', result;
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

ROLLBACK;
