\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  survivor integer;
  first_donor integer;
  second_donor integer;
  project bigint;
  job bigint;
  subscriber uuid := gen_random_uuid();
  conflicting_credit bigint;
BEGIN
  INSERT INTO auth.users(id) VALUES (subscriber);
  INSERT INTO public.voice_actors(firstname, lastname) VALUES ('Voice', 'Survivor') RETURNING id INTO survivor;
  INSERT INTO public.voice_actors(firstname, lastname) VALUES ('Voice', 'First') RETURNING id INTO first_donor;
  INSERT INTO public.voice_actors(firstname, lastname) VALUES ('Voice', 'Second') RETURNING id INTO second_donor;
  INSERT INTO public.dubbing_projects(media_id, language)
  VALUES (private.resolve_media('movie', 987654325), 'fr-FR') RETURNING id INTO project;
  SELECT id INTO STRICT job FROM public.jobs ORDER BY id LIMIT 1;

  INSERT INTO public.voice_actor_subscriptions(user_id, voice_actor_id)
  VALUES (subscriber, first_donor), (subscriber, second_donor);
  INSERT INTO public.dubbing_project_crew(dubbing_project_id, job_id, person_id)
  VALUES (project, job, first_donor), (project, job, second_donor);
  INSERT INTO public.work(dubbing_project_id, voice_actor_id, character_label_id, performance)
  VALUES (project, first_donor, private.resolve_work_character_label(project, 'Same role'), 'dialogues'), (project, first_donor, private.resolve_work_character_label(project, 'Distinct role'), 'dialogues');
  INSERT INTO public.work(dubbing_project_id, voice_actor_id, character_label_id, performance)
  VALUES (project, second_donor, private.resolve_work_character_label(project, 'Same role'), 'chant') RETURNING id INTO conflicting_credit;

  BEGIN
    PERFORM public.merge_voice_actor_duplicates_atomic(survivor, ARRAY[first_donor, second_donor]);
    RAISE EXCEPTION 'conflicting performances were merged';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;

  IF (SELECT count(*) FROM public.voice_actors WHERE id IN (first_donor, second_donor)) <> 2
     OR (SELECT count(*) FROM public.voice_actor_subscriptions WHERE user_id = subscriber) <> 2
     OR (SELECT count(*) FROM public.work WHERE dubbing_project_id = project) <> 3 THEN
    RAISE EXCEPTION 'blocked merge changed related data';
  END IF;

  UPDATE public.work SET performance = 'dialogues' WHERE id = conflicting_credit;
  PERFORM public.merge_voice_actor_duplicates_atomic(survivor, ARRAY[first_donor, second_donor]);
  IF (SELECT count(*) FROM public.voice_actor_subscriptions WHERE user_id = subscriber AND voice_actor_id = survivor) <> 1
     OR (SELECT count(*) FROM public.dubbing_project_crew WHERE dubbing_project_id = project AND person_id = survivor) <> 1
     OR (SELECT count(*) FROM public.work WHERE dubbing_project_id = project AND voice_actor_id = survivor) <> 2 THEN
    RAISE EXCEPTION 'merge failed to consolidate overlaps and preserve the distinct role';
  END IF;
END;
$$;

ROLLBACK;
