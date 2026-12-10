-- Public API: delete an EMPTY dubbing project. Projects cascade to credits (work), crew and attachments,
-- so the function refuses any project that still holds one of them and never deletes data on the way.
-- The deleted project row is kept in the audit log. Admin-only, like the other project writes.
CREATE OR REPLACE FUNCTION public.api_delete_dubbing_project(
  p_actor_id UUID,
  p_request_id UUID,
  p_project_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_metadata JSONB;
  v_project public.dubbing_projects%ROWTYPE;
  v_media public.media%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_fingerprint TEXT;
  v_audit_id UUID;
  v_credits BIGINT;
  v_crew BIGINT;
  v_attachments BIGINT;
BEGIN
  SELECT users.raw_app_meta_data INTO v_actor_metadata
  FROM auth.users AS users
  WHERE users.id = p_actor_id
  FOR SHARE;
  IF p_actor_id IS NULL OR v_actor_metadata ->> 'role' IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can delete dubbing projects' USING ERRCODE = '42501';
  END IF;
  PERFORM private.assert_contributor(p_actor_id);

  IF p_request_id IS NULL OR p_project_id IS NULL OR p_project_id <= 0 THEN
    RAISE EXCEPTION 'Project deletion fields are invalid' USING ERRCODE = '22023';
  END IF;

  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'api_delete_dubbing_project',
    'project_id', p_project_id
  )::TEXT);
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::TEXT || ':' || p_request_id::TEXT, 0)
  );

  SELECT audit.* INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_actor_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_audit.entity_type IS DISTINCT FROM 'dubbing_project'
       OR v_existing_audit.action IS DISTINCT FROM 'delete'
       OR v_existing_audit.entity_id IS DISTINCT FROM p_project_id::TEXT
       OR v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'Request id was already used with different project data' USING ERRCODE = '23505';
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'id', p_project_id,
      'language', v_existing_audit.previous_value -> 'project' ->> 'language',
      'media', v_existing_audit.metadata -> 'media',
      'audit_id', v_existing_audit.id,
      'replayed', TRUE
    );
  END IF;

  SELECT project.* INTO v_project
  FROM public.dubbing_projects AS project
  WHERE project.id = p_project_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dubbing project does not exist' USING ERRCODE = 'P0002';
  END IF;

  SELECT pg_catalog.count(*) INTO v_credits
  FROM public.work AS credit WHERE credit.dubbing_project_id = p_project_id;
  SELECT pg_catalog.count(*) INTO v_crew
  FROM public.dubbing_project_crew AS crew WHERE crew.dubbing_project_id = p_project_id;
  SELECT pg_catalog.count(*) INTO v_attachments
  FROM public.project_attachments AS attachment WHERE attachment.dubbing_project_id = p_project_id;
  IF v_credits > 0 OR v_crew > 0 OR v_attachments > 0 THEN
    RAISE EXCEPTION 'Dubbing project still has % credits, % crew assignments and % attachments',
      v_credits, v_crew, v_attachments
      USING ERRCODE = '55006';
  END IF;

  SELECT media.* INTO v_media FROM public.media AS media WHERE media.id = v_project.media_id;

  PERFORM pg_catalog.set_config('app.mutation_origin', 'api', TRUE);
  DELETE FROM public.dubbing_projects AS project WHERE project.id = p_project_id;

  v_audit_id := pg_catalog.gen_random_uuid();
  INSERT INTO public.audit_logs (
    id, user_id, entity_type, entity_id, action,
    previous_value, new_value, changed_fields, request_id, request_fingerprint, metadata
  ) VALUES (
    v_audit_id, p_actor_id, 'dubbing_project', v_project.id::TEXT, 'delete',
    pg_catalog.jsonb_build_object('project', pg_catalog.to_jsonb(v_project)),
    'null'::JSONB,
    ARRAY[]::TEXT[], p_request_id, v_fingerprint,
    pg_catalog.jsonb_build_object(
      'source', 'api_delete_dubbing_project',
      'media', pg_catalog.jsonb_build_object('kind', v_media.kind, 'content_id', v_media.content_id),
      'restore_snapshot', TRUE,
      'transaction_id', pg_catalog.pg_current_xact_id()::TEXT
    )
  );

  RETURN pg_catalog.jsonb_build_object(
    'id', v_project.id,
    'language', v_project.language,
    'media', pg_catalog.jsonb_build_object('kind', v_media.kind, 'content_id', v_media.content_id),
    'audit_id', v_audit_id,
    'replayed', FALSE
  );
END;
$$;

ALTER FUNCTION public.api_delete_dubbing_project(UUID, UUID, BIGINT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.api_delete_dubbing_project(UUID, UUID, BIGINT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_delete_dubbing_project(UUID, UUID, BIGINT) TO service_role;
