CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
BEGIN;
SELECT plan(4);
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('c0812000-0000-4000-8000-000000000001','pseudo@feed.invalid','{"username":"Ada","full_name":"Real Name"}'),
  ('c0812000-0000-4000-8000-000000000002','fullname@feed.invalid','{"full_name":"Real Name"}'),
  ('c0812000-0000-4000-8000-000000000003','blank@feed.invalid','{"username":"  ","full_name":"Real Name"}');
INSERT INTO public.audit_logs (id, user_id, entity_type, entity_id, action, points_awarded)
SELECT ('c0812000-0000-4000-8000-00000000010' || n)::uuid,
  ('c0812000-0000-4000-8000-00000000000' || n)::uuid, 'studio', '1', 'update', 1
FROM generate_series(1, 3) AS n;
SET LOCAL ROLE anon;
SELECT is((SELECT user_name FROM public.get_recent_contributions(1000) WHERE id = 'c0812000-0000-4000-8000-000000000101'), 'Ada', 'the pseudonym is shown');
SELECT is((SELECT user_name FROM public.get_recent_contributions(1000) WHERE id = 'c0812000-0000-4000-8000-000000000102'), 'Anonymous Contributor', 'a full name is never a fallback');
SELECT is((SELECT user_name FROM public.get_recent_contributions(1000) WHERE id = 'c0812000-0000-4000-8000-000000000103'), 'Anonymous Contributor', 'a blank pseudonym is anonymous');
SELECT is((SELECT count(*) FROM public.get_recent_contributions(1000) WHERE user_name = 'Real Name'), 0::bigint, 'no real name in the feed');
SELECT * FROM finish();
ROLLBACK;
