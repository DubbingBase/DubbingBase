-- The pop functions wrap pgmq.read, whose `ORDER BY msg_id LIMIT n FOR UPDATE SKIP LOCKED`
-- sorts the whole ready backlog. They must carry a function-level work_mem so that sort
-- stays in memory instead of spilling temp files.
BEGIN;

DO $$
DECLARE
  fn regprocedure;
  work_mem_setting text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.pop_media_queue_message(text,integer)'::regprocedure,
    'public.pop_media_queue_batch(text,integer,integer)'::regprocedure
  ] LOOP
    SELECT substring(setting FROM '^work_mem=(.*)$') INTO work_mem_setting
    FROM pg_proc p, unnest(p.proconfig) AS setting
    WHERE p.oid = fn AND setting LIKE 'work_mem=%';

    IF work_mem_setting IS DISTINCT FROM '16MB' THEN
      RAISE EXCEPTION '% must set work_mem = 16MB, found %', fn, work_mem_setting;
    END IF;
  END LOOP;

  -- A pop still returns the oldest ready message and hides it.
  INSERT INTO pgmq.q_wiki_extract (message, vt)
  VALUES ('{"tmdb_id":1}', now() - interval '1 minute');
  IF (SELECT count(*) FROM public.pop_media_queue_message('wiki_extract', 30)) <> 1 THEN
    RAISE EXCEPTION 'pop_media_queue_message did not return the ready message';
  END IF;
  IF (SELECT count(*) FROM public.pop_media_queue_message('wiki_extract', 30)) <> 0 THEN
    RAISE EXCEPTION 'popped message should be invisible until its timeout';
  END IF;
END
$$;

ROLLBACK;
