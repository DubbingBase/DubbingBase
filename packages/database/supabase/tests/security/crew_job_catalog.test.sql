CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;
SELECT plan(2);

SELECT is(
  (SELECT name FROM public.jobs WHERE id = 13),
  'Sous-titres',
  'the subtitles crew job is in the catalog under its fixed id'
);
SELECT cmp_ok(
  pg_catalog.nextval(pg_catalog.pg_get_serial_sequence('public.jobs', 'id')),
  '>',
  (SELECT MAX(id) FROM public.jobs)::BIGINT,
  'the identity sequence is ahead of the catalog ids'
);

SELECT * FROM finish();
ROLLBACK;
