-- These functions back authenticated admin routes, not public SQL endpoints.
CREATE FUNCTION public.admin_dashboard_stats()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH user_days AS (
    SELECT (created_at AT TIME ZONE 'UTC')::date AS date, count(*) AS total,
      count(*) FILTER (WHERE is_anonymous IS FALSE) AS count
    FROM auth.users
    GROUP BY 1
  ), actor_days AS (
    SELECT (COALESCE(created_at, now()) AT TIME ZONE 'UTC')::date AS date, count(*) AS count
    FROM public.voice_actors GROUP BY 1
  ), top_roles AS (
    SELECT w.voice_actor_id, count(*) AS role_count
    FROM public.work w
    WHERE w.voice_actor_id IS NOT NULL
    GROUP BY w.voice_actor_id
    ORDER BY role_count DESC, w.voice_actor_id
    LIMIT 10
  )
  SELECT jsonb_build_object(
    'userCount', (SELECT COALESCE(sum(total), 0) FROM user_days),
    'voiceActorCount', (SELECT COALESCE(sum(count), 0) FROM actor_days),
    'userGrowth', COALESCE((SELECT jsonb_agg(jsonb_build_object('date', date, 'count', count) ORDER BY date) FROM user_days WHERE count > 0), '[]'::jsonb),
    'voiceActorGrowth', COALESCE((SELECT jsonb_agg(jsonb_build_object('date', date, 'count', count) ORDER BY date) FROM actor_days), '[]'::jsonb),
    'topVoiceActors', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', a.id, 'firstname', a.firstname, 'lastname', a.lastname,
      'role_count', r.role_count
    ) ORDER BY r.role_count DESC, a.id) FROM top_roles r JOIN public.voice_actors a ON a.id = r.voice_actor_id), '[]'::jsonb)
  );
$$;

CREATE FUNCTION public.admin_users_page(p_page integer, p_page_size integer, p_search text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH params AS (
    SELECT least(greatest(coalesce(p_page,1),1),10000) AS page,
      least(greatest(coalesce(p_page_size,24),1),100) AS size,
      lower(left(btrim(coalesce(p_search,'')),254)) AS search
  ), matches AS (
    SELECT u.id, u.email, u.created_at, u.raw_app_meta_data
    FROM auth.users u CROSS JOIN params p
    WHERE u.is_anonymous IS NOT TRUE AND u.email <> ''
      AND (p.search = '' OR strpos(lower(u.email), p.search) > 0)
    ORDER BY u.created_at DESC NULLS LAST, u.id DESC
    LIMIT (SELECT size + 1 FROM params)
    OFFSET (SELECT (page - 1) * size FROM params)
  ), page_rows AS (
    SELECT * FROM matches
    ORDER BY created_at DESC NULLS LAST, id DESC
    LIMIT (SELECT size FROM params)
  )
  SELECT jsonb_build_object(
    'users', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'email', email, 'created_at', created_at,
      'app_metadata', jsonb_build_object(
        'role', raw_app_meta_data -> 'role',
        'blocked', coalesce(raw_app_meta_data -> 'blocked' = 'true'::jsonb, false),
        'trusted', coalesce(raw_app_meta_data -> 'trusted' = 'true'::jsonb, false)
      )
    ) ORDER BY created_at DESC NULLS LAST, id DESC) FROM page_rows), '[]'::jsonb),
    'hasMore', (SELECT count(*) FROM matches) > (SELECT size FROM params)
  );
$$;

REVOKE ALL ON FUNCTION public.admin_dashboard_stats(), public.admin_users_page(integer, integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_dashboard_stats(), public.admin_users_page(integer, integer, text)
  TO service_role;
