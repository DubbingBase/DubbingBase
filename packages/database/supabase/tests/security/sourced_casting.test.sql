CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
BEGIN;
SELECT plan(16);
INSERT INTO auth.users(id,email_confirmed_at,raw_app_meta_data) VALUES ('c0210000-0000-4000-8000-000000000001',now(),'{"trusted":true}');
INSERT INTO public.api_tokens(id,user_id,name,prefix,token_hash,scopes,trusted_issued,expires_at) VALUES
 ('c0210000-0000-4000-8000-000000000002','c0210000-0000-4000-8000-000000000001','fixture','dbk_test',repeat('c',64),ARRAY['casting:contribute'],true,now()+interval '1 day');
INSERT INTO public.media(kind,content_id) VALUES ('movie',99201221);
INSERT INTO public.dubbing_projects(id,media_id,language) OVERRIDING SYSTEM VALUE SELECT 99201221,id,'fr-FR' FROM public.media WHERE kind='movie' AND content_id=99201221;
INSERT INTO public.voice_actors(id,firstname,lastname) OVERRIDING SYSTEM VALUE VALUES (99201221,'Casting','Fixture');
CREATE FUNCTION pg_temp.contribute(body jsonb, preview boolean, suffix text DEFAULT '3') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.api_contribute_casting('c0210000-0000-4000-8000-000000000001','c0210000-0000-4000-8000-000000000002',99201221,
 ('c0210000-0000-4000-8000-00000000000'||suffix)::uuid,body,preview);
$$;
CREATE FUNCTION pg_temp.add_cast(preview boolean) RETURNS jsonb LANGUAGE sql AS $$
 SELECT pg_temp.contribute('{"operation":"add","voice_actor_id":99201221,"character_name":"Guide","source_url":"https://example.org/cast"}',preview);
$$;
INSERT INTO public.dubbing_projects(id,media_id,language) OVERRIDING SYSTEM VALUE SELECT 99201222,id,'fr-CA' FROM public.media WHERE kind='movie' AND content_id=99201221;
INSERT INTO public.work(id,dubbing_project_id,voice_actor_id,performance) OVERRIDING SYSTEM VALUE VALUES (99201222,99201222,99201221,'dialogues');
SET LOCAL ROLE service_role;
SELECT is(pg_temp.add_cast(true)->>'action','add','preview possible add');
SELECT is((SELECT count(*) FROM public.work WHERE dubbing_project_id=99201221),0::bigint,'preview did not write');
SELECT is(pg_temp.add_cast(false)->>'action','add','adds a sourced credit');
SELECT is(pg_temp.add_cast(false)->>'replayed','true','idempotent retry uses original request');
SELECT throws_ok($$SELECT pg_temp.contribute('{"operation":"add","voice_actor_id":99201221,"character_name":"Guide","source_url":"https://example.org/other"}',false)$$,'23505',NULL,'request key is bound to the evidence');
SELECT throws_ok($$SELECT pg_temp.contribute('{"operation":"delete","work_id":1,"source_url":"https://example.org/cast"}',false,'4')$$,'22023',NULL,'cannot delete a credit');
SELECT throws_ok($$SELECT pg_temp.contribute('{"operation":"add","voice_actor_id":99201221,"character_name":"Guide"}',false,'4')$$,'22023',NULL,'no unsourced write');
SELECT throws_ok($$SELECT pg_temp.contribute(jsonb_build_object('operation','correct','work_id',w.id,'expected_updated_at',w.updated_at,'performance','chant','source_url','https://example.org/cast'),false,'4') FROM public.work w WHERE w.id=99201222$$,'P0002',NULL,'cannot edit another project');
SELECT is((SELECT pg_temp.contribute(jsonb_build_object('operation','correct','work_id',w.id,'expected_updated_at',w.updated_at,'performance','chant','source_url','https://example.org/cast'),false,'4')->>'action' FROM public.work w WHERE w.dubbing_project_id=99201221),'correct','changes only a targeted existing credit');
SELECT is((SELECT performance FROM public.work WHERE dubbing_project_id=99201221),'chant','correction persists');
RESET ROLE;
SELECT is((SELECT count(*) FROM private.casting_contributions WHERE project_id=99201221 AND body->>'source_url'='https://example.org/cast'),2::bigint,'both write decisions retain their evidence');
UPDATE auth.users SET raw_app_meta_data='{"role":"admin","trusted":true}' WHERE id='c0210000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
SELECT throws_ok($$SELECT pg_temp.add_cast(false)$$,'42501',NULL,'promoting the owner invalidates the dedicated credential');
RESET ROLE;
UPDATE auth.users SET raw_app_meta_data='{"trusted":true}' WHERE id='c0210000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
SELECT is((SELECT performance FROM public.work WHERE id=99201222),'dialogues','foreign credit unchanged');
SELECT is(pg_temp.contribute('{"operation":"add","voice_actor_id":99201221,"character_name":"Guide","source_url":"https://example.org/cast"}',false,'7')->>'action','unchanged','unchanged apply acknowledged');
RESET ROLE;
DELETE FROM public.work WHERE dubbing_project_id=99201221;
SET LOCAL ROLE service_role;
SELECT throws_ok($$SELECT pg_temp.contribute('{"operation":"add","voice_actor_id":99201221,"character_name":"Guide","source_url":"https://example.org/cast"}',false,'7')$$,'PT409',NULL,'no-op retry does not recreate a removed credit');
SELECT is(pg_temp.add_cast(true)->>'action','add','preview ignores stale receipt');
SELECT * FROM finish();
ROLLBACK;
