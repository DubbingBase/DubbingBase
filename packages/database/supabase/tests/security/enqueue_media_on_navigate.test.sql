CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;
SELECT plan(12);

SELECT ok(
  NOT has_function_privilege('public', 'public.enqueue_media_fetch_on_navigate(bigint, text, interval, text, text, text)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.enqueue_media_fetch_on_navigate(bigint, text, interval, text, text, text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.enqueue_media_fetch_on_navigate(bigint, text, interval, text, text, text)', 'EXECUTE')
    AND has_function_privilege('service_role', 'public.enqueue_media_fetch_on_navigate(bigint, text, interval, text, text, text)', 'EXECUTE'),
  'navigation enqueue is service-role only'
);

-- Scans archived 2 and 40 days ago, for ids no real title uses.
INSERT INTO pgmq.a_wiki_scan (msg_id, vt, message, archived_at) OVERRIDING SYSTEM VALUE VALUES
  (9223372036854770001, now(), '{"tmdb_id":990000002,"media_type":"movie"}', now() - interval '2 days'),
  (9223372036854770002, now(), '{"tmdb_id":990000003,"media_type":"tv"}', now() - interval '40 days'),
  (9223372036854770003, now(), '{"tmdb_id":990000004,"media_type":"movie"}', now() - interval '2 days'),
  (9223372036854770004, now(), '{"tmdb_id":990000005,"media_type":"video_game"}', now() - interval '2 days');

SET LOCAL ROLE service_role;

SELECT isnt(
  public.enqueue_media_fetch_on_navigate(990000001, 'movie'),
  NULL::bigint,
  'a title with no archived scan is queued'
);
SELECT throws_like(
  $$SELECT public.enqueue_media_fetch_on_navigate(990000001, 'movie')$$,
  '%already in the wiki_scan queue%',
  'a title still in the queue raises the duplicate error'
);
SELECT is(
  public.enqueue_media_fetch_on_navigate(990000002, 'movie'),
  NULL::bigint,
  'a title scanned 2 days ago is not queued again'
);
SELECT isnt(
  public.enqueue_media_fetch_on_navigate(990000003, 'tv'),
  NULL::bigint,
  'a title scanned 40 days ago is queued again'
);
SELECT isnt(
  public.enqueue_media_fetch_on_navigate(990000004, 'tv'),
  NULL::bigint,
  'the cooldown does not leak across media types'
);
SELECT isnt(
  public.enqueue_media_fetch_on_navigate(990000004, 'movie', interval '1 day'),
  NULL::bigint,
  'a shorter cooldown argument lets an older scan through'
);
SELECT is(
  public.enqueue_media_fetch_on_navigate(990000005, 'video_game'),
  NULL::bigint,
  'a game scanned 2 days ago is not queued again'
);
SELECT isnt(
  public.enqueue_media_fetch_on_navigate(990000005, 'movie'),
  NULL::bigint,
  'a game scan does not block a movie with the same id'
);
SELECT isnt(
  public.enqueue_media_fetch_on_navigate(
    990000006, 'video_game', interval '30 days', 'Q115641620', 'Hades II', 'co9abc'
  ),
  NULL::bigint,
  'a game is queued with its resolved Wikidata item'
);
SELECT throws_like(
  $$SELECT public.enqueue_media_fetch_on_navigate(1, 'season')$$,
  '%Invalid media type%',
  'seasons and episodes are not accepted'
);

RESET ROLE;
SELECT is(
  (SELECT message->>'wiki_id' || '|' || (message->>'title') || '|' || (message->>'poster_path')
   FROM pgmq.q_wiki_scan WHERE (message->>'tmdb_id')::bigint = 990000006),
  'Q115641620|Hades II|co9abc',
  'the queued message carries the Wikidata item, title and poster'
);

SELECT * FROM finish();
ROLLBACK;
