BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(11);

INSERT INTO public.companies (id, name) OVERRIDING SYSTEM VALUE VALUES (900001, 'Seeded Maker');
INSERT INTO public.media (id, kind, content_id) OVERRIDING SYSTEM VALUE VALUES (900001, 'toy', 900001);
INSERT INTO public.media_companies (media_id, company_id) VALUES (900001, 900001);

INSERT INTO public.media (id, kind, content_id) OVERRIDING SYSTEM VALUE VALUES (900002, 'toy', 900002);
INSERT INTO public.dubbing_projects (id, language, media_id) OVERRIDING SYSTEM VALUE
VALUES (900001, 'fr-FR', 900001), (900002, 'fr-FR', 900002);

SELECT is(
  private.task_json('assign_project_studio', '900001', FALSE),
  NULL::jsonb, 'a media with a maker is not offered for studio assignment'
);
SELECT isnt(
  private.task_json('assign_project_studio', '900002', FALSE),
  NULL::jsonb, 'a media without one still is'
);

SELECT throws_ok(
  $$INSERT INTO public.companies (name, website_url) VALUES ('Bad', 'javascript:alert(1)')$$,
  '23514', NULL, 'a website must be an http(s) URL'
);

SET LOCAL ROLE anon;
SELECT results_eq(
  $$SELECT company.name FROM public.media_companies AS link
    JOIN public.companies AS company ON company.id = link.company_id
    WHERE link.media_id = 900001$$,
  $$VALUES ('Seeded Maker'::text)$$,
  'anyone reads the companies of a media'
);
SELECT throws_ok(
  $$INSERT INTO public.companies (name) VALUES ('Anonymous')$$,
  '42501', NULL, 'anonymous visitors cannot create a company'
);

RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"role":"authenticated","app_metadata":{},"user_metadata":{"role":"admin"}}';
SELECT throws_ok(
  $$INSERT INTO public.companies (name) VALUES ('Self declared')$$,
  '42501', NULL, 'a role in user_metadata grants nothing'
);
SELECT throws_ok(
  $$INSERT INTO public.media_companies (media_id, company_id) VALUES (900001, 900001)$$,
  '42501', NULL, 'an ordinary account cannot link a company'
);

SET LOCAL request.jwt.claims = '{"role":"authenticated","app_metadata":{"role":"editor"}}';
SELECT lives_ok(
  $$UPDATE public.companies SET city = 'Lyon' WHERE id = 900001$$,
  'an editor updates a company'
);
SELECT results_eq(
  $$SELECT city FROM public.companies WHERE id = 900001$$,
  $$VALUES ('Lyon'::text)$$,
  'the editor update is stored'
);

RESET ROLE;
SET LOCAL ROLE service_role;
SELECT throws_ok(
  $$DELETE FROM public.companies WHERE id = 900001$$,
  '42501', NULL, 'the server key only reads, as for studios'
);

RESET ROLE;
DELETE FROM public.companies WHERE id = 900001;
SELECT is_empty(
  $$SELECT 1 FROM public.media_companies WHERE company_id = 900001$$,
  'deleting a company removes its links'
);

SELECT * FROM finish();
ROLLBACK;
