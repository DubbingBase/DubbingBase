CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
BEGIN;
SELECT plan(7);
SELECT ok(NOT has_function_privilege('authenticated','public.admin_dashboard_stats()','execute'), 'stats are service-only');
SELECT ok(NOT has_function_privilege('anon','public.admin_users_page(integer,integer,text)','execute')
  AND NOT has_function_privilege('authenticated','public.admin_users_page(integer,integer,text)','execute'), 'directory is service-only');
INSERT INTO auth.users (id, email, created_at, is_anonymous, raw_app_meta_data) VALUES
  ('b0812000-0000-4000-8000-000000000001','first@adminkeyset.invalid','2000-02-01Z',false,'{}'),
  ('b0812000-0000-4000-8000-000000000002','second@adminkeyset.invalid','2000-02-01Z',false,'{"trusted":true,"internal":"not returned"}'),
  ('b0812000-0000-4000-8000-000000000003','anon@adminkeyset.invalid','2000-02-01Z',true,'{}');
INSERT INTO public.voice_actors (firstname,lastname,created_at)
VALUES ('Fixture','Metrics','2000-02-01T22:00:00Z');
SET LOCAL ROLE service_role;
SELECT is(public.admin_users_page(1,1,'ADMINKEYSET.INVALID')->'users'->0->>'email','second@adminkeyset.invalid','global email search with deterministic tie breaking');
SELECT is(public.admin_users_page(1,1,'adminkeyset.invalid')->>'hasMore','true','page detects another result');
SELECT is(public.admin_users_page(2,1,'adminkeyset.invalid')->'users'->0->>'email','first@adminkeyset.invalid','page 2 returns another user, not the anonymous account');
SELECT ok(NOT (public.admin_users_page(1,1,'adminkeyset.invalid')->'users'->0->'app_metadata' ? 'internal'), 'private app metadata is excluded');
SELECT ok((public.admin_dashboard_stats()->'userGrowth') @> '[{"date":"2000-02-01","count":2}]'
  AND (public.admin_dashboard_stats()->'voiceActorGrowth') @> '[{"date":"2000-02-01","count":1}]',
  'dashboard aggregates registered users and actors by UTC day');
SELECT * FROM finish();
ROLLBACK;
