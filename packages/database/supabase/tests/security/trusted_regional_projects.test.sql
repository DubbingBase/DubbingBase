CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
BEGIN;
SELECT plan(7);
INSERT INTO auth.users(id, email_confirmed_at, raw_app_meta_data) VALUES
 ('c0200000-0000-4000-8000-000000000001', now(), '{"trusted":true}'),
 ('c0200000-0000-4000-8000-000000000002', now(), '{}'),
 ('c0200000-0000-4000-8000-000000000003', now(), '{"trusted":true,"blocked":true}'),
 ('c0200000-0000-4000-8000-000000000004', NULL, '{"trusted":true}');
INSERT INTO public.media(kind,content_id) VALUES ('tv',99201220);
SET LOCAL ROLE service_role;
CREATE FUNCTION pg_temp.add_region(actor uuid, media bigint DEFAULT 99201220)
RETURNS boolean LANGUAGE SQL AS $$
 SELECT replayed FROM public.api_create_dubbing_project(actor,
 'c0200000-0000-4000-8000-000000000005',media,'tv','fr-FR')
$$;
SELECT throws_ok($$SELECT pg_temp.add_region('c0200000-0000-4000-8000-000000000002')$$,'42501',NULL,'ordinary contributor cannot create a standalone project');
SELECT throws_ok($$SELECT pg_temp.add_region('c0200000-0000-4000-8000-000000000003')$$,'42501',NULL,'blocked trusted editor cannot create');
SELECT throws_ok($$SELECT pg_temp.add_region('c0200000-0000-4000-8000-000000000004')$$,'42501',NULL,'unconfirmed trusted editor cannot create');
SELECT throws_ok($$SELECT pg_temp.add_region('c0200000-0000-4000-8000-000000000001',99201221)$$,'23503',NULL,'trusted cannot implicitly create missing provider media');
SELECT is(pg_temp.add_region('c0200000-0000-4000-8000-000000000001'),false,'trusted creates the first regional project on existing media');
SELECT is(pg_temp.add_region('c0200000-0000-4000-8000-000000000001'),true,'retry replays the audited creation');
SELECT is((SELECT count(*) FROM public.dubbing_projects p JOIN public.media m ON m.id=p.media_id
 WHERE m.kind='tv' AND m.content_id=99201220 AND p.language='fr-FR'),1::bigint,'exactly one project persists');
SELECT * FROM finish();
ROLLBACK;
