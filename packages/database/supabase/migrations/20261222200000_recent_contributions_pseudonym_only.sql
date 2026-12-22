-- This feed is public: show the chosen pseudonym or a neutral label, never the account's full name.
CREATE OR REPLACE FUNCTION public.get_recent_contributions(limit_param INTEGER DEFAULT 10)
RETURNS TABLE(
  id UUID,
  user_name TEXT,
  action TEXT,
  entity_type TEXT,
  entity_id TEXT,
  entity_name TEXT,
  points_awarded INTEGER,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  SELECT
    audit.id,
    COALESCE(
      NULLIF(pg_catalog.btrim(auth_user.raw_user_meta_data->>'username'), ''),
      'Anonymous Contributor'
    ) AS user_name,
    audit.action,
    audit.entity_type,
    audit.entity_id,
    CASE
      WHEN audit.entity_type IN ('voice_actors', 'voice_actor') THEN (
        SELECT actor.firstname || COALESCE(' ' || actor.lastname, '')
        FROM public.voice_actors AS actor
        WHERE actor.id::TEXT = audit.entity_id
        LIMIT 1
      )
      WHEN audit.entity_type IN ('studios', 'studio') THEN (
        SELECT studio.name
        FROM public.studios AS studio
        WHERE studio.id::TEXT = audit.entity_id
        LIMIT 1
      )
      ELSE 'Unknown'
    END AS entity_name,
    audit.points_awarded,
    audit.created_at
  FROM public.audit_logs AS audit
  JOIN auth.users AS auth_user ON auth_user.id = audit.user_id
  WHERE audit.action <> 'noop'
  ORDER BY audit.created_at DESC
  LIMIT limit_param;
END;
$$;
NOTIFY pgrst, 'reload schema';
