-- delete_voice_actor_work_link deleted only the credit, so a credit with votes could not be deleted
-- (votes.work_id has no cascade). It now deletes the votes first, in the same transaction, and keeps
-- them in the audit entry (`removed_votes`) like the editor's cast removal does. Everything else is
-- unchanged: permission, optimistic check, idempotent replay and restore snapshot.
CREATE OR REPLACE FUNCTION public.delete_voice_actor_work_link(
  p_user_id UUID,
  p_request_id UUID,
  p_work_id BIGINT,
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS TABLE(work_id BIGINT, audit_log_id UUID, replayed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_work public.work%ROWTYPE;
  v_existing_audit public.audit_logs%ROWTYPE;
  v_fingerprint TEXT;
  v_voice_actor_id BIGINT;
  v_audit_id UUID;
  v_removed_votes JSONB;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL OR p_work_id IS NULL OR p_work_id <= 0 THEN
    RAISE EXCEPTION 'Voice actor work deletion fields are invalid'
      USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('voice-work-request:' || p_user_id::TEXT || ':' || p_request_id::TEXT, 0)
  );
  v_fingerprint := pg_catalog.md5(pg_catalog.jsonb_build_object(
    'operation', 'delete_voice_actor_work_link',
    'work_id', p_work_id,
    'expected_updated_at', p_expected_updated_at
  )::TEXT);
  SELECT audit.* INTO v_existing_audit
  FROM public.audit_logs AS audit
  WHERE audit.user_id = p_user_id AND audit.request_id = p_request_id;
  IF FOUND THEN
    IF v_existing_audit.request_fingerprint IS DISTINCT FROM v_fingerprint
       OR v_existing_audit.entity_type <> 'work'
       OR v_existing_audit.action <> 'delete' THEN
      RAISE EXCEPTION 'Request id was already used with different work data'
        USING ERRCODE = '23505';
    END IF;
    v_voice_actor_id := NULLIF(v_existing_audit.previous_value ->> 'voice_actor_id', '')::BIGINT;
    PERFORM public.require_voice_actor_work_permission(p_user_id, v_voice_actor_id);
    RETURN QUERY SELECT p_work_id, v_existing_audit.id, TRUE;
    RETURN;
  END IF;

  SELECT work.* INTO v_work
  FROM public.work AS work
  WHERE work.id = p_work_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Work not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.require_voice_actor_work_permission(p_user_id, v_work.voice_actor_id);
  IF v_work.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Work changed since it was loaded' USING ERRCODE = '40001';
  END IF;

  PERFORM pg_catalog.set_config('app.controlled_voice_actor_work_mutation', 'true', TRUE);
  WITH removed AS (
    DELETE FROM public.votes AS vote WHERE vote.work_id = p_work_id RETURNING vote.*
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(removed) ORDER BY removed.id), '[]'::JSONB)
  INTO v_removed_votes
  FROM removed;
  DELETE FROM public.work AS work WHERE work.id = p_work_id;
  v_audit_id := public.audit_voice_actor_work_mutation(
    p_user_id, p_request_id, v_fingerprint, p_work_id, 'delete',
    pg_catalog.to_jsonb(v_work), 'null'::JSONB,
    pg_catalog.jsonb_build_object(
      'dubbing_project_id', v_work.dubbing_project_id,
      'voice_actor_id', v_work.voice_actor_id,
      'restore_snapshot', TRUE
    ) || CASE WHEN v_removed_votes <> '[]'::JSONB
      THEN pg_catalog.jsonb_build_object('removed_votes', v_removed_votes)
      ELSE '{}'::JSONB
    END
  );
  RETURN QUERY SELECT p_work_id, v_audit_id, FALSE;
END;
$$;
