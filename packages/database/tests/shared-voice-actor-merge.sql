\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  admin_id uuid := gen_random_uuid();
  regular_id uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid();
  survivor bigint;
  donor bigint;
  second_donor bigint;
  project bigint;
  preview jsonb;
  v_receipt jsonb;
  replay jsonb;
  donor_picture text;
BEGIN
  IF has_function_privilege('authenticated', 'public.apply_voice_actor_merge(uuid,uuid,bigint,bigint[],text,jsonb,text,text)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.preview_voice_actor_merge(bigint,bigint[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'unscoped roles can run the shared merge RPCs directly';
  END IF;

  INSERT INTO auth.users(id, raw_app_meta_data)
  VALUES (admin_id, '{"role":"admin"}'), (regular_id, '{"role":"user"}');
  INSERT INTO public.voice_actors(firstname, lastname, bio, profile_picture)
  VALUES ('Test', 'Actor', 'A', '1/keep.jpg') RETURNING id INTO survivor;
  INSERT INTO public.voice_actors(firstname, lastname, bio, awards, profile_picture)
  VALUES ('Test', 'Actor B', 'B', 'Best actor', '2/source.jpg')
  RETURNING id, profile_picture INTO donor, donor_picture;
  INSERT INTO public.voice_actors(id, firstname, lastname, date_of_birth, tmdb_id)
  VALUES (2147484300, 'Test', 'Actor C', '1985-01-02', 2147484400) RETURNING id INTO second_donor;
  INSERT INTO public.images(bucket, path, author, license)
  VALUES ('voice_actor_profile_pictures', donor_picture, 'Image creator', 'cc0-1.0');

  preview := public.preview_voice_actor_merge(survivor, ARRAY[donor, second_donor]);
  IF NOT preview @> '{"fields":[{"field":"profile_picture","conflict":true,"options":[{"value":{"credit":{"author":"Image creator"}}}]}]}'::jsonb THEN
    RAISE EXCEPTION 'missing picture conflict or attribution: %', preview;
  END IF;
  IF preview ->> 'previewToken' <> public.preview_voice_actor_merge(survivor, ARRAY[second_donor, donor]) ->> 'previewToken' THEN
    RAISE EXCEPTION 'preview depends on input order';
  END IF;

  INSERT INTO public.dubbing_projects(media_id, language)
  VALUES (private.resolve_media('movie', 987654326), 'fr-FR') RETURNING id INTO project;
  INSERT INTO public.work(dubbing_project_id, voice_actor_id, character_label_id)
  VALUES (project, donor, private.resolve_work_character_label(project, 'New role'));

  BEGIN
    PERFORM public.apply_voice_actor_merge(admin_id, request_id, survivor, ARRAY[donor, second_donor],
      preview ->> 'previewToken', '{}'::jsonb, 'Verified duplicates');
    RAISE EXCEPTION 'accepted stale preview after credit insert';
  EXCEPTION WHEN SQLSTATE 'PT412' THEN NULL;
  END;

  preview := public.preview_voice_actor_merge(survivor, ARRAY[donor, second_donor]);
  BEGIN
    PERFORM public.apply_voice_actor_merge(regular_id, request_id, survivor, ARRAY[donor, second_donor],
      preview ->> 'previewToken', '{}'::jsonb, 'Verified duplicates');
    RAISE EXCEPTION 'non-admin applied a merge';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.apply_voice_actor_merge(admin_id, request_id, survivor, ARRAY[donor, second_donor],
      preview ->> 'previewToken', jsonb_build_object('bio', survivor), 'Verified duplicates');
    RAISE EXCEPTION 'accepted a missing picture choice';
  EXCEPTION WHEN SQLSTATE 'PT422' THEN NULL;
  END;

  INSERT INTO public.user_voice_actor_links (user_id, voice_actor_id) VALUES (regular_id, donor);
  preview := public.preview_voice_actor_merge(survivor, ARRAY[donor, second_donor]);
  IF NOT preview -> 'blockers' ? 'profile_claim_transfer' OR preview::text LIKE '%' || regular_id::text || '%' THEN
    RAISE EXCEPTION 'missing claim blocker or leaked user identity';
  END IF;
  BEGIN
    PERFORM public.apply_voice_actor_merge(admin_id, request_id, survivor, ARRAY[donor, second_donor],
      preview ->> 'previewToken', '{}', 'Verified duplicates');
    RAISE EXCEPTION 'transferred a claimed profile';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  DELETE FROM public.user_voice_actor_links WHERE user_id = regular_id AND voice_actor_id = donor;

  preview := public.preview_voice_actor_merge(survivor, ARRAY[donor, second_donor]);
  v_receipt := public.apply_voice_actor_merge(admin_id, request_id, survivor, ARRAY[donor, second_donor],
    preview ->> 'previewToken', jsonb_build_object('lastname', survivor, 'bio', donor, 'profile_picture', donor), 'Verified duplicates');
  IF NOT EXISTS (SELECT 1 FROM public.voice_actors WHERE id = survivor AND bio = 'B'
    AND awards = 'Best actor' AND profile_picture = donor_picture AND date_of_birth = '1985-01-02'
    AND tmdb_id = 2147484400)
    OR public.find_voice_actor_merge_survivor(donor) IS DISTINCT FROM survivor
    OR NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE id = (v_receipt ->> 'auditId')::uuid)
    OR NOT EXISTS (SELECT 1 FROM private.voice_actor_merge_requests
      WHERE audit_id = (v_receipt ->> 'auditId')::uuid AND reason = 'Verified duplicates') THEN
    RAISE EXCEPTION 'merge did not keep selections, alias or audit';
  END IF;

  replay := public.apply_voice_actor_merge(admin_id, request_id, survivor, ARRAY[second_donor, donor],
    preview ->> 'previewToken', jsonb_build_object('lastname', survivor, 'profile_picture', donor, 'bio', donor), 'Verified duplicates');
  IF replay <> v_receipt || '{"replayed":true}'::jsonb THEN
    RAISE EXCEPTION 'retry did not return the original receipt';
  END IF;
  BEGIN
    PERFORM public.apply_voice_actor_merge(admin_id, request_id, survivor, ARRAY[donor, second_donor],
      preview ->> 'previewToken', '{}', 'Changed request');
    RAISE EXCEPTION 'accepted changed payload for an existing key';
  EXCEPTION WHEN SQLSTATE 'PT423' THEN NULL;
  END;
END;
$$;

ROLLBACK;
